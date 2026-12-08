import { z } from 'zod';
import {
  ChronicleEntryKindSchema,
  EvalCategorySchema,
  EvalIdSchema,
  ManaBandSchema,
  MilestoneIdSchema,
  VerdictLaneSchema,
} from './enums.js';

/**
 * Canonical 18-op StateDiffOp whitelist (Spec 03 §3.3).
 * Zero Direct LLM DB Writes: only these validated opcodes may mutate PostgreSQL.
 */
export const StateDiffOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('MODIFY_BODY_INTEGRITY'),
    entityId: z.string().min(1),
    delta: z.number(),
    woundNote: z.string().optional(),
  }),
  z.object({
    op: z.literal('MODIFY_MANA_RESERVE'),
    playerId: z.string().min(1),
    deltaMana: z.number(),
    deltaHeat: z.number().optional(),
  }),
  z.object({
    op: z.literal('MODIFY_STAMINA'),
    playerId: z.string().min(1),
    delta: z.number(),
  }),
  z.object({
    op: z.literal('MODIFY_TOXICITY'),
    playerId: z.string().min(1),
    delta: z.number(),
    toxinTag: z.string().optional(),
  }),
  z.object({
    op: z.literal('APPLY_STATUS'),
    entityId: z.string().min(1),
    statusTag: z.string().min(1),
    durationSec: z.number().int().positive().optional(),
  }),
  z.object({
    op: z.literal('REMOVE_STATUS'),
    entityId: z.string().min(1),
    statusTag: z.string().min(1),
  }),
  z.object({
    op: z.literal('CONSUME_ITEM'),
    playerId: z.string().min(1),
    itemId: z.string().min(1),
    qty: z.number().int().positive(),
  }),
  z.object({
    op: z.literal('TRANSFER_STANDARD_ITEM'),
    fromEntityId: z.string().min(1),
    toEntityId: z.string().min(1),
    itemId: z.string().min(1),
    qty: z.number().int().positive(),
  }),
  z.object({
    op: z.literal('DAMAGE_PROP'),
    nodeId: z.string().min(1),
    propId: z.string().min(1),
    severity: z.enum(['MINOR', 'MAJOR', 'DESTROYED']),
  }),
  z.object({
    op: z.literal('SET_PROP_TAG'),
    nodeId: z.string().min(1),
    propId: z.string().min(1),
    tag: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    op: z.literal('SET_ROOM_AMBIENT_FLAG'),
    nodeId: z.string().min(1),
    key: z.string().min(1),
    value: z.union([z.boolean(), z.string(), z.number()]),
  }),
  z.object({
    op: z.literal('SPAWN_EPHEMERAL_PROP'),
    nodeId: z.string().min(1),
    propTag: z.string().min(1),
    description: z.string().min(1),
  }),
  z.object({
    op: z.literal('MOVE_ENTITY_LOCAL'),
    entityId: z.string().min(1),
    fromNodeId: z.string().min(1),
    toNodeId: z.string().min(1),
  }),
  z.object({
    op: z.literal('MODIFY_NPC_RELATION'),
    npcId: z.string().min(1),
    playerId: z.string().min(1),
    deltaTrust: z.number().int().optional(),
    deltaFear: z.number().int().optional(),
    deltaRespect: z.number().int().optional(),
    privateMemory: z
      .object({
        salience: z.number().int().min(1).max(100),
        fact: z.string().min(1),
      })
      .optional(),
  }),
  z.object({
    op: z.literal('KILL_NPC'),
    npcId: z.string().min(1),
    causeSummary: z.string().min(1),
  }),
  z.object({
    op: z.literal('PROPOSE_PLAYER_NODE'),
    parentNodeId: z.string().min(1),
    factionId: z.string().min(1),
    proposalKind: z.enum(['POI', 'STRONGHOLD']),
    blueprintJson: z.record(z.unknown()),
  }),
  z.object({
    op: z.literal('CLAIM_MANIFESTED_UNIQUE'),
    uniqueId: z.string().min(1),
    expectedVersion: z.number().int().positive(),
    winnerPlayerId: z.string().min(1),
  }),
  z.object({
    op: z.literal('EMIT_WORLD_EVENT'),
    nodeId: z.string().min(1),
    eventType: z.string().min(1),
    severity: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    summaryProse: z.string().min(1),
  }),
]);
export type StateDiffOp = z.infer<typeof StateDiffOpSchema>;

export const StateDiffPatchSchema = z.object({
  patchId: z.string().min(1),
  roomId: z.string().min(1),
  expectedRoomEpoch: z.number().int().nonnegative(),
  lane: VerdictLaneSchema,
  ops: z.array(StateDiffOpSchema),
});
export type StateDiffPatch = z.infer<typeof StateDiffPatchSchema>;

export const WoundRecordSchema = z.object({
  id: z.string().min(1),
  location: z.enum(['HEAD', 'TORSO', 'LEFT_ARM', 'RIGHT_ARM', 'LEGS', 'INTERNAL_CHANNELS']),
  severity: z.enum(['MINOR', 'MODERATE', 'SEVERE', 'CRITICAL']),
  tags: z.array(z.string()),
  healingTicksRemaining: z.number().int().nonnegative(),
});
export type WoundRecord = z.infer<typeof WoundRecordSchema>;

export const PlayerHiddenPhysicsSchema = z.object({
  playerId: z.string().min(1),
  coreDensity: z.number().min(1).max(500),
  manaReserve: z.number().nonnegative(),
  manaMax: z.number().positive(),
  channelTolerance: z.number().positive(),
  channelHeat: z.number().nonnegative().default(0),
  bodyIntegrity: z.number().min(0).max(100),
  staminaReserve: z.number().nonnegative(),
  toxicityLoad: z.number().min(0).max(100),
  activeWounds: z.array(WoundRecordSchema),
  capabilityTags: z.array(z.string()),
  originHook: z.string(),
});
export type PlayerHiddenPhysics = z.infer<typeof PlayerHiddenPhysicsSchema>;

export const RoomOccupantStateSchema = z.object({
  playerId: z.string().min(1),
  joinedSeq: z.number().int().nonnegative(),
  subLocaleTag: z.string().min(1),
  isStealthed: z.boolean(),
  lastActiveAtMs: z.number().nonnegative(),
});
export type RoomOccupantState = z.infer<typeof RoomOccupantStateSchema>;

export const QueuedPlayerActionSchema = z.object({
  actionId: z.string().min(1),
  playerId: z.string().min(1),
  rawText: z.string().min(1).max(400),
  receivedAtMs: z.number().nonnegative(),
  isHiddenIntent: z.boolean(),
  subLocaleTag: z.string().optional(),
  whisperTargetIds: z.array(z.string()).optional(),
});
export type QueuedPlayerAction = z.infer<typeof QueuedPlayerActionSchema>;

/**
 * RoomEntrySnapshot (Spec 01 §2.7, Spec 03 §4.2):
 * Synthesized strictly from current physical room state when a player enters
 * at `entrySeq`, guaranteeing zero leakage of historical messages (`room_seq < entrySeq`).
 */
export const RoomEntrySnapshotSchema = z.object({
  roomNodeId: z.string().min(1),
  recipientPlayerId: z.string().min(1),
  entrySeq: z.number().int().nonnegative(),
  locationTitle: z.string().min(1),
  derivedFrom: z.object({
    baseSkinRef: z.string(),
    activeAmbientFlags: z.array(z.string()),
    visibleProps: z.array(z.string()),
    visibleOccupantIds: z.array(z.string()),
    visibleNpcIds: z.array(z.string()),
    perceivedManaBand: ManaBandSchema,
    privatePerceptionHooks: z.array(z.string()),
  }),
  renderedEntryProse: z.string().min(1),
});
export type RoomEntrySnapshot = z.infer<typeof RoomEntrySnapshotSchema>;

/**
 * Dark Fantasy Origin Hook (Spec 04 §2):
 * Ties new players organically into launch faction conflicts with zero UI buttons.
 */
export const OriginHookSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  factionSlug: z.string().min(1),
  factionName: z.string().min(1),
  openingProse: z.string().min(1),
  rumorHooks: z.array(z.string()).min(1),
  startingNodeSlug: z.string().min(1),
  initialTags: z.array(z.string()),
});
export type OriginHook = z.infer<typeof OriginHookSchema>;

/**
 * Per-player chronicle record hydrated from `player_chronicle_entries`
 * joined with `room_public_narration` using monotonic BIGSERIAL `cursorId`.
 */
export const ChronicleEntrySchema = z.object({
  cursorId: z.number().int().nonnegative(),
  playerId: z.string().min(1).optional(),
  roomId: z.string().min(1).optional(),
  roomSeq: z.number().int().nonnegative(),
  kind: ChronicleEntryKindSchema,
  playerInputEcho: z.string().nullable(),
  prose: z.string(),
  privateProse: z.string().nullable().optional(),
  createdAtIso: z.string(),
});
export type ChronicleEntry = z.infer<typeof ChronicleEntrySchema>;

/**
 * Telemetry record matching `llm_usage_ledger` (Spec 03 §2.5 & §5.1).
 */
export const LlmUsageRecordSchema = z.object({
  id: z.number().int().nonnegative().optional(),
  playerId: z.string().nullable().optional(),
  roomId: z.string().nullable().optional(),
  provider: z.string().min(1),
  modelId: z.string().min(1),
  purpose: z.string().min(1),
  inputTokens: z.number().int().nonnegative(),
  cachedReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  thinkingTokens: z.number().int().nonnegative(),
  costMicroUsd: z.number().int().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
  wasRefusalFallback: z.boolean().optional(),
  createdAtIso: z.string().optional(),
});
export type LlmUsageRecord = z.infer<typeof LlmUsageRecordSchema>;

/**
 * Golden Eval & Milestone Exit Gate Contracts (Spec 04 §1 & §3.1).
 */
export interface GoldenEvalInput {
  actorId: string;
  delayMs?: number;
  rawChat: string;
  subLocaleTag?: string;
}

export interface GoldenEvalAssertion {
  expectedLane?: z.infer<typeof VerdictLaneSchema>;
  forbiddenProsePatterns?: RegExp[];
  mustContainAuditFields?: string[];
  dbInvariants: string[];
  maxLatencyMs?: number;
  maxCostUsd?: number;
}

export interface GoldenEvalCase {
  id: z.infer<typeof EvalIdSchema>;
  slug?: string;
  title: string;
  milestone: z.infer<typeof MilestoneIdSchema>;
  category: z.infer<typeof EvalCategorySchema>;
  setupSeed: string;
  inputs: GoldenEvalInput[];
  assertions: GoldenEvalAssertion;
}

export const GoldenEvalResultSchema = z.object({
  evalId: EvalIdSchema,
  title: z.string().min(1),
  milestone: MilestoneIdSchema,
  category: EvalCategorySchema,
  passed: z.boolean(),
  durationMs: z.number().nonnegative(),
  checksPassed: z.number().int().nonnegative(),
  checksTotal: z.number().int().nonnegative(),
  metrics: z.record(z.union([z.number(), z.string(), z.boolean()])).optional(),
  failures: z.array(z.string()),
});
export type GoldenEvalResult = z.infer<typeof GoldenEvalResultSchema>;

export const MilestoneGateSchema = z.object({
  milestone: MilestoneIdSchema,
  name: z.string().min(1),
  targetPhase: z.string().min(1),
  requiredEvals: z.array(EvalIdSchema),
  exitCriteria: z.array(z.string()).min(1),
});
export type MilestoneGate = z.infer<typeof MilestoneGateSchema>;

export interface MilestoneGateStatus {
  gate: MilestoneGate;
  passed: boolean;
  evalResults: GoldenEvalResult[];
}
