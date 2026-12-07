import {
  CANONICAL_STATE_DIFF_OPS,
  HIDDEN_PHYSICS_BOUNDS,
  LANE_B_ALLOWED_OPS,
  LANE_B_RELATION_DELTA_CLAMP,
  StateDiffPatchSchema,
  type BladesEffect,
  type BladesPosition,
  type ClockPort,
  type CsprngRollRecord,
  type NpcRecord,
  type NpcRepository,
  type OutcomeTier,
  type PlayerHiddenPhysics,
  type PlayerRecord,
  type PlayerRepository,
  type StateDiffOp,
  type StateDiffPatch,
  type UniqueRepository,
  type VerdictAuditRecord,
  type VerdictAuditRepository,
  type WorldEdge,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';

export interface RoomPropView {
  readonly propId: string;
  readonly name: string;
  readonly tags: string[];
  readonly broken?: boolean;
}

export interface StateDiffValidationContext {
  readonly room: WorldNode;
  readonly adjacentEdges: readonly WorldEdge[];
  readonly presentPlayers: ReadonlyMap<string, PlayerRecord>;
  readonly playerPhysics: ReadonlyMap<string, PlayerHiddenPhysics>;
  readonly presentNpcs: ReadonlyMap<string, NpcRecord>;
  readonly roomProps: ReadonlyMap<string, RoomPropView>;
  readonly actingPlayerId: string;
  readonly outcomeTier?: OutcomeTier;
  readonly position?: BladesPosition;
  readonly effect?: BladesEffect;
  readonly maxSingleTurnHealing?: number;
  readonly allowConsensualPvp?: boolean;
}

export interface StateDiffViolation {
  readonly opIndex: number;
  readonly opType: string;
  readonly code:
    | 'SCHEMA_INVALID'
    | 'UNWHITELISTED_OPCODE'
    | 'LANE_B_OPCODE_FORBIDDEN'
    | 'LANE_B_DELTA_OUT_OF_BOUNDS'
    | 'ROOM_SCOPE_VIOLATION'
    | 'CORE_HUB_SANCTUARY_VIOLATION'
    | 'ECONOMIC_CONSERVATION_VIOLATION'
    | 'MAGNITUDE_CLAMP_VIOLATION'
    | 'INVALID_ADJACENT_EXIT'
    | 'STALE_ROOM_EPOCH';
  readonly message: string;
}

export interface StateDiffValidationResult {
  readonly valid: boolean;
  readonly violations: StateDiffViolation[];
  readonly acceptedOps: StateDiffOp[];
  readonly crimeWitnessedInCoreHub: boolean;
}

/**
 * Resolves the destination node ID when traversing an edge from `currentRoomId`,
 * supporting bidirectional return-travel (`toNodeId -> fromNodeId`).
 */
export function resolveEdgeDestination(edge: WorldEdge, currentRoomId: string): string | null {
  if (edge.fromNodeId === currentRoomId) {
    return edge.toNodeId;
  }
  if (edge.isBidirectional && edge.toNodeId === currentRoomId) {
    return edge.fromNodeId;
  }
  return null;
}

const CANONICAL_OP_SET = new Set<string>(CANONICAL_STATE_DIFF_OPS);
const LANE_B_OP_SET = new Set<string>(LANE_B_ALLOWED_OPS);
const DEFAULT_MAX_SINGLE_TURN_HEAL = 35;

/**
 * Strict whitelist & invariant validator for all 18 canonical StateDiffOp opcodes (D8, D5, AX-07).
 *
 * Guarantees:
 * - Zero non-whitelisted opcodes (blocks MINT_CURRENCY, CREATE_PERMANENT_ITEM, APPEND_NPC_PUBLIC_MEMORY).
 * - LANE_B_SOCIAL strictly locked to MODIFY_NPC_RELATION with ±5 delta clamp + private memory only.
 * - CORE_HUB blocks prop destruction, NPC killing, and non-consensual PvP harm.
 * - Room-scope firewall ensures entities/props/uniques belong to the active room and exits exist.
 * - Economic conservation ensures actors only consume/transfer items they actually own.
 */
export function validateStateDiffPatch(
  rawPatch: unknown,
  ctx: StateDiffValidationContext,
): StateDiffValidationResult {
  const violations: StateDiffViolation[] = [];

  // Early check for unwhitelisted opcode names before discriminatedUnion throws generic message
  if (rawPatch && typeof rawPatch === 'object' && 'ops' in rawPatch) {
    const rawOps = (rawPatch as { ops?: unknown }).ops;
    if (Array.isArray(rawOps)) {
      rawOps.forEach((entry, idx) => {
        if (entry && typeof entry === 'object' && 'op' in entry) {
          const opName = String((entry as { op?: unknown }).op);
          if (!CANONICAL_OP_SET.has(opName)) {
            violations.push({
              opIndex: idx,
              opType: opName,
              code: 'UNWHITELISTED_OPCODE',
              message: `Opcode "${opName}" is forbidden (not in 18 canonical StateDiffOp whitelist; ex-nihilo minting/public memory injection blocked).`,
            });
          }
        }
      });
    }
  }

  if (violations.length > 0) {
    return {
      valid: false,
      violations,
      acceptedOps: [],
      crimeWitnessedInCoreHub: false,
    };
  }

  const parsed = StateDiffPatchSchema.safeParse(rawPatch);
  if (!parsed.success) {
    return {
      valid: false,
      violations: parsed.error.issues.map((issue) => ({
        opIndex: typeof issue.path[1] === 'number' ? issue.path[1] : -1,
        opType: 'UNKNOWN',
        code: 'SCHEMA_INVALID' as const,
        message: `${issue.path.join('.')}: ${issue.message}`,
      })),
      acceptedOps: [],
      crimeWitnessedInCoreHub: false,
    };
  }

  const patch: StateDiffPatch = parsed.data;
  if (patch.roomId !== ctx.room.id) {
    violations.push({
      opIndex: -1,
      opType: 'PATCH',
      code: 'ROOM_SCOPE_VIOLATION',
      message: `Patch roomId (${patch.roomId}) does not match active room (${ctx.room.id}).`,
    });
  }

  if (patch.expectedRoomEpoch !== ctx.room.roomEpoch) {
    violations.push({
      opIndex: -1,
      opType: 'PATCH',
      code: 'STALE_ROOM_EPOCH',
      message: `Patch expectedRoomEpoch (${patch.expectedRoomEpoch}) != current roomEpoch (${ctx.room.roomEpoch}).`,
    });
  }

  const isCoreHub = ctx.room.mutabilityZone === 'CORE_HUB';
  const maxHeal = ctx.maxSingleTurnHealing ?? DEFAULT_MAX_SINGLE_TURN_HEAL;
  const adjacentTargetIds = new Set<string>();
  for (const edge of ctx.adjacentEdges) {
    const dest = resolveEdgeDestination(edge, ctx.room.id);
    if (dest) adjacentTargetIds.add(dest);
  }
  let crimeWitnessedInCoreHub = false;

  const isEntityPresent = (id: string): boolean =>
    ctx.presentPlayers.has(id) || ctx.presentNpcs.has(id);

  patch.ops.forEach((op, idx) => {
    // 1. Lane B hard opcode ceiling
    if (patch.lane === 'LANE_B_SOCIAL') {
      if (!LANE_B_OP_SET.has(op.op)) {
        violations.push({
          opIndex: idx,
          opType: op.op,
          code: 'LANE_B_OPCODE_FORBIDDEN',
          message: `LANE_B_SOCIAL strictly permits only MODIFY_NPC_RELATION; rejected "${op.op}".`,
        });
        return;
      }
      if (op.op === 'MODIFY_NPC_RELATION') {
        const deltas = [op.trustDelta ?? 0, op.fearDelta ?? 0, op.respectDelta ?? 0];
        if (deltas.some((d) => Math.abs(d) > LANE_B_RELATION_DELTA_CLAMP)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'LANE_B_DELTA_OUT_OF_BOUNDS',
            message: `LANE_B_SOCIAL relation deltas must stay within ±${LANE_B_RELATION_DELTA_CLAMP}.`,
          });
          return;
        }
      }
    }

    // 2. Per-opcode semantic, scope, sanctuary, and conservation validation
    switch (op.op) {
      case 'MODIFY_BODY_INTEGRITY': {
        if (!isEntityPresent(op.targetId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Target "${op.targetId}" is not present in room "${ctx.room.id}".`,
          });
          return;
        }
        if (op.delta > maxHeal) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'MAGNITUDE_CLAMP_VIOLATION',
            message: `Single-turn healing (${op.delta}) exceeds hard ceiling (${maxHeal}).`,
          });
          return;
        }
        // CORE_HUB blocks non-consensual PvP damage to other players
        if (
          isCoreHub &&
          op.delta < 0 &&
          op.targetId !== ctx.actingPlayerId &&
          ctx.presentPlayers.has(op.targetId)
        ) {
          const targetPlayer = ctx.presentPlayers.get(op.targetId);
          const consensual = Boolean(ctx.allowConsensualPvp && targetPlayer?.pvpOptIn);
          if (!consensual) {
            crimeWitnessedInCoreHub = true;
            violations.push({
              opIndex: idx,
              opType: op.op,
              code: 'CORE_HUB_SANCTUARY_VIOLATION',
              message: `Non-consensual PvP harm against "${op.targetId}" is forbidden in CORE_HUB.`,
            });
          }
        }
        break;
      }

      case 'MODIFY_MANA_RESERVE': {
        if (!ctx.presentPlayers.has(op.actorId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Actor "${op.actorId}" is not present in room "${ctx.room.id}".`,
          });
          return;
        }
        const phys = ctx.playerPhysics.get(op.actorId);
        if (phys) {
          const nextReserve = phys.manaReserve + op.delta;
          if (nextReserve < -0.001) {
            violations.push({
              opIndex: idx,
              opType: op.op,
              code: 'MAGNITUDE_CLAMP_VIOLATION',
              message: `Mana spend (${op.delta}) drives manaReserve below 0.`,
            });
          }
          if (nextReserve > phys.manaMax * HIDDEN_PHYSICS_BOUNDS.manaOverloadMaxRatio) {
            violations.push({
              opIndex: idx,
              opType: op.op,
              code: 'MAGNITUDE_CLAMP_VIOLATION',
              message: `Mana gain (${op.delta}) exceeds 1.25x manaMax hard ceiling.`,
            });
          }
        }
        break;
      }

      case 'MODIFY_STAMINA': {
        if (!ctx.presentPlayers.has(op.actorId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Actor "${op.actorId}" is not present in room "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'MODIFY_TOXICITY': {
        if (!isEntityPresent(op.targetId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Target "${op.targetId}" is not present in room "${ctx.room.id}".`,
          });
          return;
        }
        if (
          isCoreHub &&
          op.delta > 0 &&
          op.targetId !== ctx.actingPlayerId &&
          ctx.presentPlayers.has(op.targetId)
        ) {
          const targetPlayer = ctx.presentPlayers.get(op.targetId);
          const consensual = Boolean(ctx.allowConsensualPvp && targetPlayer?.pvpOptIn);
          if (!consensual) {
            crimeWitnessedInCoreHub = true;
            violations.push({
              opIndex: idx,
              opType: op.op,
              code: 'CORE_HUB_SANCTUARY_VIOLATION',
              message: `Non-consensual poisoning (MODIFY_TOXICITY +${op.delta}) against "${op.targetId}" is forbidden in CORE_HUB.`,
            });
          }
        }
        break;
      }

      case 'APPLY_STATUS':
      case 'REMOVE_STATUS': {
        if (!isEntityPresent(op.targetId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Target "${op.targetId}" is not present in room "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'CONSUME_ITEM': {
        const actor = ctx.presentPlayers.get(op.actorId);
        if (!actor) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Actor "${op.actorId}" not in room "${ctx.room.id}".`,
          });
          return;
        }
        const owned = actor.inventoryJson.find((i) => i.itemId === op.itemId);
        if (!owned || owned.quantity < op.quantity) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ECONOMIC_CONSERVATION_VIOLATION',
            message: `Actor "${op.actorId}" does not own ${op.quantity}x "${op.itemId}".`,
          });
        }
        break;
      }

      case 'TRANSFER_STANDARD_ITEM': {
        if (!isEntityPresent(op.fromEntityId) || !isEntityPresent(op.toEntityId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Both transfer endpoints (${op.fromEntityId} -> ${op.toEntityId}) must be in room "${ctx.room.id}".`,
          });
          return;
        }
        const sender = ctx.presentPlayers.get(op.fromEntityId);
        if (sender) {
          const owned = sender.inventoryJson.find((i) => i.itemId === op.itemId);
          if (!owned || owned.quantity < op.quantity) {
            violations.push({
              opIndex: idx,
              opType: op.op,
              code: 'ECONOMIC_CONSERVATION_VIOLATION',
              message: `Sender "${op.fromEntityId}" lacks ${op.quantity}x "${op.itemId}" (cannot mint on transfer).`,
            });
          }
        }
        break;
      }

      case 'DAMAGE_PROP': {
        if (op.roomId !== ctx.room.id) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `DAMAGE_PROP roomId (${op.roomId}) != active room (${ctx.room.id}).`,
          });
          return;
        }
        if (isCoreHub) {
          crimeWitnessedInCoreHub = true;
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'CORE_HUB_SANCTUARY_VIOLATION',
            message: `Destroying core architecture/prop "${op.propId}" is forbidden in CORE_HUB.`,
          });
          return;
        }
        if (!ctx.roomProps.has(op.propId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Prop "${op.propId}" does not exist in room "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'SET_PROP_TAG': {
        if (op.roomId !== ctx.room.id || !ctx.roomProps.has(op.propId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Prop "${op.propId}" not found in room "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'SET_ROOM_AMBIENT_FLAG':
      case 'SPAWN_EPHEMERAL_PROP': {
        if (op.roomId !== ctx.room.id) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `${op.op} roomId (${op.roomId}) != active room (${ctx.room.id}).`,
          });
        }
        break;
      }

      case 'MOVE_ENTITY_LOCAL': {
        if (!isEntityPresent(op.entityId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `Moving entity "${op.entityId}" is not in room "${ctx.room.id}".`,
          });
          return;
        }
        if (!adjacentTargetIds.has(op.toRoomId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'INVALID_ADJACENT_EXIT',
            message: `Destination "${op.toRoomId}" is not an adjacent exit from "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'MODIFY_NPC_RELATION': {
        if (!ctx.presentNpcs.has(op.npcId) || !ctx.presentPlayers.has(op.playerId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `MODIFY_NPC_RELATION requires both NPC "${op.npcId}" and player "${op.playerId}" in room "${ctx.room.id}".`,
          });
        }
        break;
      }

      case 'KILL_NPC': {
        if (!ctx.presentNpcs.has(op.npcId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `NPC "${op.npcId}" is not present in room "${ctx.room.id}".`,
          });
          return;
        }
        if (isCoreHub) {
          crimeWitnessedInCoreHub = true;
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'CORE_HUB_SANCTUARY_VIOLATION',
            message: `Killing NPC "${op.npcId}" is blocked by lethal sanctuary guards in CORE_HUB.`,
          });
        }
        break;
      }

      case 'PROPOSE_PLAYER_NODE': {
        if (isCoreHub) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'CORE_HUB_SANCTUARY_VIOLATION',
            message: 'Cannot found unauthorized player POI/stronghold directly inside CORE_HUB.',
          });
        }
        break;
      }

      case 'CLAIM_MANIFESTED_UNIQUE': {
        if (op.roomId !== ctx.room.id || !ctx.presentPlayers.has(op.actorId)) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `CLAIM_MANIFESTED_UNIQUE must target room "${ctx.room.id}" and a present actor.`,
          });
        }
        break;
      }

      case 'EMIT_WORLD_EVENT': {
        if (op.roomId !== ctx.room.id) {
          violations.push({
            opIndex: idx,
            opType: op.op,
            code: 'ROOM_SCOPE_VIOLATION',
            message: `EMIT_WORLD_EVENT roomId (${op.roomId}) != active room (${ctx.room.id}).`,
          });
        }
        break;
      }
    }
  });

  return {
    valid: violations.length === 0,
    violations,
    acceptedOps: violations.length === 0 ? patch.ops : [],
    crimeWitnessedInCoreHub,
  };
}

/* -------------------------------------------------------------------------- */
/* Atomic Commit + Pre-Narration Immutable Audit Log                          */
/* -------------------------------------------------------------------------- */

export interface CommitStateDiffPorts {
  readonly worldRepo: WorldRepository;
  readonly playerRepo: PlayerRepository;
  readonly npcRepo: NpcRepository;
  readonly uniqueRepo: UniqueRepository;
  readonly auditRepo: VerdictAuditRepository;
  readonly clock: ClockPort;
}

export interface CommitStateDiffRequest {
  readonly patch: StateDiffPatch;
  readonly validationCtx: StateDiffValidationContext;
  readonly tickBatchId: string;
  readonly actorIds: string[];
  readonly rawInputsJson: unknown;
  readonly intentJson: unknown;
  readonly conservationCheck: Record<string, unknown> | null;
  readonly position: BladesPosition | null;
  readonly effect: BladesEffect | null;
  readonly csprngRoll: CsprngRollRecord | null;
  readonly llmCostMicroUsd?: number;
  readonly totalLatencyMs?: number;
}

export interface CommitStateDiffResult {
  readonly committed: boolean;
  readonly validation: StateDiffValidationResult;
  readonly newRoomSeq: number;
  readonly newRoomEpoch: number;
  readonly auditRecord: VerdictAuditRecord | null;
  readonly uniqueClaimOutcomes: Array<{ uniqueId: string; ok: boolean; reason?: string }>;
}

/**
 * Validates `StateDiffPatch`, applies all mutations through repository ports
 * (including CAS on player_hidden_physics and world_uniques), advances `room_seq`,
 * and persists the immutable `VerdictAuditRecord` BEFORE narration runs.
 */
export async function commitValidatedStateDiff(
  req: CommitStateDiffRequest,
  ports: CommitStateDiffPorts,
): Promise<CommitStateDiffResult> {
  const validation = validateStateDiffPatch(req.patch, req.validationCtx);
  if (!validation.valid) {
    return {
      committed: false,
      validation,
      newRoomSeq: req.validationCtx.room.roomSeq,
      newRoomEpoch: req.validationCtx.room.roomEpoch,
      auditRecord: null,
      uniqueClaimOutcomes: [],
    };
  }

  const nowIso = ports.clock.now().toISOString();
  const uniqueClaimOutcomes: Array<{ uniqueId: string; ok: boolean; reason?: string }> = [];
  let bumpEpoch = false;

  const savePhysicsOrThrow = async (
    nextPhysics: PlayerHiddenPhysics,
    expectedVersion: number,
  ): Promise<void> => {
    const saved = await ports.playerRepo.saveHiddenPhysicsCas(nextPhysics, expectedVersion);
    if (!saved) {
      throw new Error(
        `CAS conflict saving player_hidden_physics for "${nextPhysics.playerId}" (expected version ${expectedVersion}).`,
      );
    }
  };

  for (const op of validation.acceptedOps) {
    switch (op.op) {
      case 'MODIFY_BODY_INTEGRITY': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.targetId);
        if (phys) {
          const nextIntegrity = Math.max(0, Math.min(100, Number((phys.bodyIntegrity + op.delta).toFixed(2))));
          const nextWounds = op.wound ? [...phys.activeWounds, op.wound] : phys.activeWounds;
          await savePhysicsOrThrow(
            {
              ...phys,
              bodyIntegrity: nextIntegrity,
              activeWounds: nextWounds,
              updatedAt: nowIso,
            },
            phys.version,
          );
          if (nextIntegrity <= 0) {
            const p = await ports.playerRepo.getById(op.targetId);
            if (p) {
              await ports.playerRepo.upsertPlayer({ ...p, isAlive: false, updatedAt: nowIso });
            }
          }
        }
        break;
      }

      case 'MODIFY_MANA_RESERVE': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.actorId);
        if (phys) {
          const nextMana = Math.max(
            0,
            Math.min(
              phys.manaMax * HIDDEN_PHYSICS_BOUNDS.manaOverloadMaxRatio,
              Number((phys.manaReserve + op.delta).toFixed(2)),
            ),
          );
          const nextHeat = Math.max(0, Number((phys.channelHeat + (op.deltaHeat ?? 0)).toFixed(2)));
          await savePhysicsOrThrow(
            {
              ...phys,
              manaReserve: nextMana,
              channelHeat: nextHeat,
              updatedAt: nowIso,
            },
            phys.version,
          );
        }
        break;
      }

      case 'MODIFY_STAMINA': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.actorId);
        if (phys) {
          const nextStamina = Math.max(0, Math.min(100, Number((phys.staminaReserve + op.delta).toFixed(2))));
          await savePhysicsOrThrow(
            { ...phys, staminaReserve: nextStamina, updatedAt: nowIso },
            phys.version,
          );
        }
        break;
      }

      case 'MODIFY_TOXICITY': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.targetId);
        if (phys) {
          const nextTox = Math.max(0, Math.min(100, Number((phys.toxicityLoad + op.delta).toFixed(2))));
          await savePhysicsOrThrow(
            { ...phys, toxicityLoad: nextTox, updatedAt: nowIso },
            phys.version,
          );
        }
        break;
      }

      case 'APPLY_STATUS': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.targetId);
        if (phys && !phys.tags.includes(op.statusTag)) {
          await savePhysicsOrThrow(
            { ...phys, tags: [...phys.tags, op.statusTag], updatedAt: nowIso },
            phys.version,
          );
        }
        break;
      }

      case 'REMOVE_STATUS': {
        const phys = await ports.playerRepo.getHiddenPhysics(op.targetId);
        if (phys && phys.tags.includes(op.statusTag)) {
          await savePhysicsOrThrow(
            { ...phys, tags: phys.tags.filter((t) => t !== op.statusTag), updatedAt: nowIso },
            phys.version,
          );
        }
        break;
      }

      case 'CONSUME_ITEM': {
        const actor = await ports.playerRepo.getById(op.actorId);
        if (actor) {
          const nextInv = actor.inventoryJson
            .map((item) =>
              item.itemId === op.itemId
                ? { ...item, quantity: item.quantity - op.quantity }
                : item,
            )
            .filter((item) => item.quantity > 0);
          await ports.playerRepo.upsertPlayer({ ...actor, inventoryJson: nextInv, updatedAt: nowIso });
        }
        break;
      }

      case 'TRANSFER_STANDARD_ITEM': {
        const sender = await ports.playerRepo.getById(op.fromEntityId);
        const receiver = await ports.playerRepo.getById(op.toEntityId);
        if (sender && receiver) {
          const itemRef = sender.inventoryJson.find((i) => i.itemId === op.itemId);
          if (itemRef && itemRef.quantity >= op.quantity) {
            const senderInv = sender.inventoryJson
              .map((i) => (i.itemId === op.itemId ? { ...i, quantity: i.quantity - op.quantity } : i))
              .filter((i) => i.quantity > 0);
            const existingRecv = receiver.inventoryJson.find((i) => i.itemId === op.itemId);
            const recvInv = existingRecv
              ? receiver.inventoryJson.map((i) =>
                  i.itemId === op.itemId ? { ...i, quantity: i.quantity + op.quantity } : i,
                )
              : [
                  ...receiver.inventoryJson,
                  { itemId: itemRef.itemId, name: itemRef.name, quantity: op.quantity, tags: [...itemRef.tags] },
                ];
            await ports.playerRepo.upsertPlayer({ ...sender, inventoryJson: senderInv, updatedAt: nowIso });
            await ports.playerRepo.upsertPlayer({ ...receiver, inventoryJson: recvInv, updatedAt: nowIso });
          }
        }
        break;
      }

      case 'DAMAGE_PROP':
      case 'SET_PROP_TAG':
      case 'SPAWN_EPHEMERAL_PROP': {
        bumpEpoch = true;
        const room = await ports.worldRepo.getNodeById(op.roomId);
        if (room) {
          const nextAmbient = {
            ...room.ambientFlagsJson,
            lastPropMutation: { op: op.op, at: nowIso },
          };
          await ports.worldRepo.upsertNode({ ...room, ambientFlagsJson: nextAmbient, updatedAt: nowIso });
        }
        break;
      }

      case 'SET_ROOM_AMBIENT_FLAG': {
        bumpEpoch = true;
        const room = await ports.worldRepo.getNodeById(op.roomId);
        if (room) {
          await ports.worldRepo.upsertNode({
            ...room,
            ambientFlagsJson: { ...room.ambientFlagsJson, [op.flag]: op.value },
            updatedAt: nowIso,
          });
        }
        break;
      }

      case 'MOVE_ENTITY_LOCAL': {
        const mover = await ports.playerRepo.getById(op.entityId);
        const destRoom = await ports.worldRepo.getNodeById(op.toRoomId);
        if (mover && destRoom) {
          await ports.playerRepo.upsertPlayer({
            ...mover,
            currentNodeId: destRoom.id,
            joinedRoomSeq: destRoom.roomSeq,
            subLocaleTag: null,
            updatedAt: nowIso,
          });
        }
        break;
      }

      case 'MODIFY_NPC_RELATION': {
        const existing = await ports.npcRepo.getRelation(op.npcId, op.playerId);
        const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
        const nextTrust = clamp((existing?.trustScore ?? 0) + (op.trustDelta ?? 0), -100, 100);
        const nextFear = clamp((existing?.fearScore ?? 0) + (op.fearDelta ?? 0), 0, 100);
        const nextRespect = clamp((existing?.respectScore ?? 0) + (op.respectDelta ?? 0), -100, 100);
        const memories = existing ? [...existing.privateMemoriesJson] : [];
        if (op.privateMemory) {
          memories.push({
            ts: nowIso,
            salience: op.privateMemory.salience,
            summary: op.privateMemory.summary,
          });
        }
        await ports.npcRepo.upsertRelation({
          npcId: op.npcId,
          playerId: op.playerId,
          trustScore: nextTrust,
          fearScore: nextFear,
          respectScore: nextRespect,
          privateMemoriesJson: memories.slice(-25),
          lastInteractionAt: nowIso,
        });
        break;
      }

      case 'KILL_NPC': {
        bumpEpoch = true;
        await ports.npcRepo.markDead(op.npcId, nowIso, null);
        break;
      }

      case 'CLAIM_MANIFESTED_UNIQUE': {
        bumpEpoch = true;
        const claimRes = await ports.uniqueRepo.claimManifestedUnique({
          uniqueId: op.uniqueId,
          roomId: op.roomId,
          winnerPlayerId: op.actorId,
          expectedVersion: op.expectedVersion,
          chronicleNote: `Claimed in room ${op.roomId} during turn ${req.tickBatchId}.`,
        });
        uniqueClaimOutcomes.push(
          claimRes.ok
            ? { uniqueId: op.uniqueId, ok: true }
            : { uniqueId: op.uniqueId, ok: false, reason: claimRes.reason },
        );
        break;
      }

      case 'EMIT_WORLD_EVENT': {
        await ports.worldRepo.appendWorldEvent({
          id: `evt_${req.tickBatchId}_${Math.random().toString(36).slice(2, 8)}`,
          nodeId: op.roomId,
          eventType: op.eventType,
          severity: op.severity,
          actorIds: req.actorIds,
          witnessIds: [...req.validationCtx.presentPlayers.keys()],
          summaryProse: op.summaryProse ?? `${op.eventType} occurred in ${op.roomId}`,
          payloadJson: op.payload,
          propagatedUpToLevel: null,
          occurredAt: nowIso,
        });
        break;
      }

      case 'PROPOSE_PLAYER_NODE': {
        await ports.worldRepo.appendWorldEvent({
          id: `evt_node_prop_${req.tickBatchId}`,
          nodeId: op.parentNodeId,
          eventType: 'PLAYER_NODE_PROPOSED',
          severity: 3,
          actorIds: [op.founderPlayerId],
          witnessIds: [...req.validationCtx.presentPlayers.keys()],
          summaryProse: `Player ${op.founderPlayerId} proposed ${op.proposalKind} under ${op.parentNodeId}.`,
          payloadJson: op.nodeSpecJson,
          propagatedUpToLevel: null,
          occurredAt: nowIso,
        });
        break;
      }
    }
  }

  const { roomSeq: newRoomSeq, roomEpoch: newRoomEpoch } = await ports.worldRepo.incrementRoomSeq(
    req.patch.roomId,
    bumpEpoch,
  );

  // Write immutable mechanical VerdictAuditRecord BEFORE narration runs!
  const auditRecord = await ports.auditRepo.appendAudit({
    roomId: req.patch.roomId,
    roomEpoch: newRoomEpoch,
    roomSeq: newRoomSeq,
    tickBatchId: req.tickBatchId,
    actorIds: req.actorIds,
    lane: req.patch.lane,
    rawInputsJson: req.rawInputsJson,
    intentJson: req.intentJson,
    conservationCheck: req.conservationCheck,
    position: req.position,
    effect: req.effect,
    csprngRoll: req.csprngRoll,
    stateDiffPatch: validation.acceptedOps,
    proseOutput: '', // Updated or kept in chronicle; mechanical truth is already sealed here
    llmCostMicroUsd: req.llmCostMicroUsd ?? 0,
    totalLatencyMs: req.totalLatencyMs ?? 0,
    createdAt: nowIso,
  });

  return {
    committed: true,
    validation,
    newRoomSeq,
    newRoomEpoch,
    auditRecord,
    uniqueClaimOutcomes,
  };
}
