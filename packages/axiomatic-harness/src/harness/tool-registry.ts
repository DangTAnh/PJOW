import { randomInt } from 'node:crypto';
import type {
  AxiomRepository,
  BladesEffect,
  BladesPosition,
  ClockPort,
  CsprngRollRecord,
  NpcRecord,
  NpcRepository,
  OutcomeTier,
  PlayerHiddenPhysics,
  PlayerRecord,
  PlayerRepository,
  PrecedentRecord,
  StateDiffOp,
  StateDiffPatch,
  UniqueRepository,
  VerdictAuditRepository,
  VerdictLane,
  WorldAxiom,
  WorldEdge,
  WorldNode,
  WorldRepository,
} from '@pjow/shared-contracts';
import {
  evaluateMaterialChemistry,
  type ChemistryEvaluationResult,
} from '../axioms/world-axioms.js';
import {
  simulateFallTrauma,
  simulateManaEmission,
  verifyConservationClaim,
  type ConservationClaimCheck,
  type FallTraumaResult,
  type ManaEmissionResult,
  type ManaEmissionSite,
} from '../axioms/mana-physics.js';
import {
  PrecedentRegistryEngine,
  type CompiledFastPathRule,
  type PrecedentLookupResult,
} from '../precedents/precedent-engine.js';
import {
  commitValidatedStateDiff,
  type CommitStateDiffResult,
  type RoomPropView,
  type StateDiffValidationContext,
} from '../validator/state-diff-validator.js';
import {
  sanitizeScenePropsForAdjudication,
  type RawSceneProp,
  type SanitizedSceneProp,
} from './stage0-router.js';

/* -------------------------------------------------------------------------- */
/* Execution Guards: Hard max_tool_rounds & Budget Circuit Breaker (D15 #6)   */
/* -------------------------------------------------------------------------- */

export interface BudgetCircuitBreakerConfig {
  readonly maxToolRoundsAlpha: number; // 1..2
  readonly maxToolRoundsNorthStar: number; // 3
  readonly maxThinkingTokensPerTurn: number; // 1500
  readonly maxTurnCostMicroUsd: number;
  readonly monthlyPlayerSoftCapCents: number;
}

export const DEFAULT_CIRCUIT_BREAKER_CONFIG: BudgetCircuitBreakerConfig = {
  maxToolRoundsAlpha: 2,
  maxToolRoundsNorthStar: 3,
  maxThinkingTokensPerTurn: 1500,
  maxTurnCostMicroUsd: 25_000, // $0.025 ceiling per complex turn
  monthlyPlayerSoftCapCents: 1_200, // $12 fair-use soft tiering cap
};

export interface TurnExecutionBudgetState {
  readonly mode: 'ALPHA_HYBRID' | 'NORTH_STAR_REACT';
  toolRoundsUsed: number;
  readonly maxToolRounds: number;
  thinkingTokensBudget: number;
  turnCostMicroUsd: number;
  tripped: boolean;
  tripReason: string | null;
}

export class BudgetCircuitBreaker {
  private readonly cfg: BudgetCircuitBreakerConfig;

  constructor(cfg: Partial<BudgetCircuitBreakerConfig> = {}) {
    this.cfg = { ...DEFAULT_CIRCUIT_BREAKER_CONFIG, ...cfg };
  }

  createTurnBudget(params: {
    readonly mode: 'ALPHA_HYBRID' | 'NORTH_STAR_REACT';
    readonly requestedThinkingBudget: number;
    readonly playerMonthlyLlmCentsUsed?: number;
  }): TurnExecutionBudgetState {
    const maxToolRounds =
      params.mode === 'ALPHA_HYBRID'
        ? this.cfg.maxToolRoundsAlpha
        : this.cfg.maxToolRoundsNorthStar;

    const overMonthlyCap =
      (params.playerMonthlyLlmCentsUsed ?? 0) >= this.cfg.monthlyPlayerSoftCapCents;

    const effectiveThinking = overMonthlyCap
      ? 0
      : Math.max(0, Math.min(this.cfg.maxThinkingTokensPerTurn, params.requestedThinkingBudget));

    return {
      mode: params.mode,
      toolRoundsUsed: 0,
      maxToolRounds,
      thinkingTokensBudget: effectiveThinking,
      turnCostMicroUsd: 0,
      tripped: false,
      tripReason: overMonthlyCap ? 'MONTHLY_FAIR_USE_SOFT_TIER' : null,
    };
  }

  recordToolRound(state: TurnExecutionBudgetState, costMicroUsd = 0): void {
    state.toolRoundsUsed += 1;
    state.turnCostMicroUsd += costMicroUsd;

    if (state.turnCostMicroUsd > this.cfg.maxTurnCostMicroUsd) {
      state.tripped = true;
      state.tripReason = 'MAX_TURN_COST_EXCEEDED';
      state.thinkingTokensBudget = 0;
    } else if (state.toolRoundsUsed > state.maxToolRounds) {
      state.tripped = true;
      state.tripReason = 'MAX_TOOL_ROUNDS_EXCEEDED';
      state.thinkingTokensBudget = 0;
    }
  }

  assertCanRunAnotherRound(state: TurnExecutionBudgetState): void {
    if (state.tripped || state.toolRoundsUsed >= state.maxToolRounds) {
      state.tripped = true;
      state.tripReason ??= 'MAX_TOOL_ROUNDS_REACHED';
      throw new Error(`Harness BudgetCircuitBreaker tripped: ${state.tripReason}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Unified HarnessToolRegistry (6 Canonical Primitives — D15)                 */
/* -------------------------------------------------------------------------- */

export interface SanitizedSceneSnapshot {
  readonly room: WorldNode;
  readonly adjacentEdges: WorldEdge[];
  readonly actor: PlayerRecord;
  readonly actorPhysics: PlayerHiddenPhysics | null;
  readonly presentPlayers: PlayerRecord[];
  readonly presentNpcs: NpcRecord[];
  readonly sanitizedProps: SanitizedSceneProp[];
  readonly activeAxioms: WorldAxiom[];
}

export interface VerifyConservationArgs {
  readonly actorId: string;
  readonly roomId: string;
  readonly rawActionText: string;
  readonly axiomRefs: string[];
  readonly proposedOutputEnergyJoules?: number;
  readonly proposedManaEmitRate?: number;
  readonly proposedDurationSec?: number;
  readonly distanceMeters?: number;
  readonly hasConduit?: boolean;
  readonly isPropulsionAttempt?: boolean;
  readonly emissionSite?: ManaEmissionSite;
  readonly chemicalPairs?: Array<[string, string]>;
  readonly verifiedSceneTags?: readonly string[];
  readonly freefallHeightMeters?: number;
  readonly freefallSurface?: 'STONE' | 'DIRT' | 'WATER' | 'SOFT';
  readonly freefallBrakingFraction?: number;
}

export interface VerifyConservationResult {
  readonly allowed: boolean;
  readonly claimCheck: ConservationClaimCheck;
  readonly manaSimulation: ManaEmissionResult | null;
  readonly chemistry: ChemistryEvaluationResult | null;
  readonly fallTrauma: FallTraumaResult | null;
}

export type ActorStatBucket = 'POOR' | 'AVERAGE' | 'SKILLED' | 'MASTER';

export interface RollCsprngArgs {
  readonly actorId: string;
  readonly position: BladesPosition;
  readonly effect: BladesEffect;
  readonly actorStatBucket: ActorStatBucket;
  readonly tacticalMod: number; // Clamped to [-3, +3]
  readonly citedVerifiedTags: readonly string[];
}

export interface ProposeStateDiffArgs {
  readonly roomId: string;
  readonly turnId: string;
  readonly lane: VerdictLane;
  readonly ops: StateDiffOp[];
  readonly actingPlayerId: string;
  readonly actorIds: string[];
  readonly rawInputsJson: unknown;
  readonly intentJson: unknown;
  readonly conservationCheck: Record<string, unknown> | null;
  readonly position: BladesPosition | null;
  readonly effect: BladesEffect | null;
  readonly csprngRoll: CsprngRollRecord | null;
  readonly outcomeTier?: OutcomeTier;
  readonly rawProps?: readonly RawSceneProp[];
  readonly llmCostMicroUsd?: number;
  readonly totalLatencyMs?: number;
}

export interface RecordPrecedentArgs {
  readonly discovererPlayerId: string;
  readonly discoveredAtNodeId: string;
  readonly precedentCode: string;
  readonly title: string;
  readonly axiomCodes: string[];
  readonly phenomenonDescription: string;
  readonly conservationFormula: Record<string, unknown>;
  readonly conservationPassed: boolean;
  readonly compiledRule?: CompiledFastPathRule;
}

export type BatchedToolCall =
  | { readonly id: string; readonly tool: 'inspect_state'; readonly args: Parameters<HarnessToolRegistry['inspect_state']>[0] }
  | { readonly id: string; readonly tool: 'query_precedents'; readonly args: Parameters<HarnessToolRegistry['query_precedents']>[0] }
  | { readonly id: string; readonly tool: 'verify_conservation'; readonly args: VerifyConservationArgs }
  | { readonly id: string; readonly tool: 'roll_csprng'; readonly args: RollCsprngArgs };

export interface BatchedToolResult {
  readonly id: string;
  readonly tool: BatchedToolCall['tool'];
  readonly result: unknown;
}

export interface HarnessToolRegistryDeps {
  readonly worldRepo: WorldRepository;
  readonly playerRepo: PlayerRepository;
  readonly npcRepo: NpcRepository;
  readonly axiomRepo: AxiomRepository;
  readonly precedentEngine: PrecedentRegistryEngine;
  readonly uniqueRepo: UniqueRepository;
  readonly auditRepo: VerdictAuditRepository;
  readonly clock: ClockPort;
  readonly circuitBreaker?: BudgetCircuitBreaker;
}

/**
 * Unified Tool-Driven Harness implementing all 6 canonical primitives (D15):
 *   1. inspect_state
 *   2. query_precedents
 *   3. verify_conservation
 *   4. roll_csprng (Node crypto.randomInt — NEVER LLM RNG!)
 *   5. propose_state_diff (18-op whitelist validator + ACID commit + VerdictAuditRecord)
 *   6. record_precedent (PROPOSED -> VERIFIED_CONSERVATION -> FROZEN_CANON)
 *
 * Supports Batched Multi-Tool Calling (Promise.all) and hard max_tool_rounds / BudgetCircuitBreaker.
 */
export class HarnessToolRegistry {
  private readonly deps: HarnessToolRegistryDeps;
  public readonly circuitBreaker: BudgetCircuitBreaker;

  constructor(deps: HarnessToolRegistryDeps) {
    this.deps = deps;
    this.circuitBreaker = deps.circuitBreaker ?? new BudgetCircuitBreaker();
  }

  /** Primitive 1: Inspect canonical room & physics state (UGC text stripped — CaMeL). */
  async inspect_state(args: {
    readonly roomId: string;
    readonly actorId: string;
    readonly includeHiddenPhysics?: boolean;
    readonly includeWorldAxioms?: boolean;
    readonly rawProps?: readonly RawSceneProp[];
  }): Promise<SanitizedSceneSnapshot> {
    const [room, adjacentEdges, actor, presentPlayers, presentNpcs, actorPhysics, activeAxioms] =
      await Promise.all([
        this.deps.worldRepo.getNodeById(args.roomId),
        this.deps.worldRepo.getEdgesFrom(args.roomId),
        this.deps.playerRepo.getById(args.actorId),
        this.deps.playerRepo.listByNode(args.roomId),
        this.deps.npcRepo.listByNode(args.roomId, true),
        args.includeHiddenPhysics === false
          ? Promise.resolve(null)
          : this.deps.playerRepo.getHiddenPhysics(args.actorId),
        args.includeWorldAxioms === false
          ? Promise.resolve<WorldAxiom[]>([])
          : this.deps.axiomRepo.listActiveAxioms(),
      ]);

    if (!room) {
      throw new Error(`Room not found: ${args.roomId}`);
    }
    if (!actor) {
      throw new Error(`Actor not found: ${args.actorId}`);
    }

    const skinProps = extractPropsFromRoomNode(room);
    const mergedRawProps: RawSceneProp[] = [
      ...skinProps,
      ...(args.rawProps ?? []),
    ];

    return {
      room,
      adjacentEdges,
      actor,
      actorPhysics,
      presentPlayers,
      presentNpcs,
      sanitizedProps: sanitizeScenePropsForAdjudication(mergedRawProps),
      activeAxioms,
    };
  }

  /** Primitive 2: Semantic lookup in `precedent_registry` via pgvector port. */
  async query_precedents(args: {
    readonly intentSummary: string;
    readonly involvedTags?: readonly string[];
    readonly topK?: number;
  }): Promise<PrecedentLookupResult> {
    return this.deps.precedentEngine.lookupMatchingPrecedent(args);
  }

  /** Primitive 3: Deterministic quantitative conservation, mana, chemistry, and trauma check. */
  async verify_conservation(args: VerifyConservationArgs): Promise<VerifyConservationResult> {
    const [room, physics] = await Promise.all([
      this.deps.worldRepo.getNodeById(args.roomId),
      this.deps.playerRepo.getHiddenPhysics(args.actorId),
    ]);
    if (!room) {
      throw new Error(`Room not found: ${args.roomId}`);
    }
    if (!physics) {
      throw new Error(`Hidden physics not found for actor: ${args.actorId}`);
    }

    const proposedManaTotalCost =
      args.proposedManaEmitRate !== undefined && args.proposedDurationSec !== undefined
        ? args.proposedManaEmitRate * args.proposedDurationSec
        : undefined;

    const claimCheck = verifyConservationClaim({
      rawActionText: args.rawActionText,
      physics,
      proposedOutputEnergyJoules: args.proposedOutputEnergyJoules,
      proposedManaCost: proposedManaTotalCost,
    });

    if (!claimCheck.allowed) {
      return {
        allowed: false,
        claimCheck,
        manaSimulation: null,
        chemistry: null,
        fallTrauma: null,
      };
    }

    let manaSimulation: ManaEmissionResult | null = null;
    if (args.proposedManaEmitRate !== undefined && args.proposedDurationSec !== undefined) {
      manaSimulation = simulateManaEmission({
        physics,
        ambientManaDensity: room.ambientManaDensity,
        dischargeRateMpPerSec: args.proposedManaEmitRate,
        durationSec: args.proposedDurationSec,
        distanceMeters: args.distanceMeters,
        hasConduit: args.hasConduit,
        isPropulsionAttempt: args.isPropulsionAttempt,
        emissionSite: args.emissionSite,
      });
    }

    let chemistry: ChemistryEvaluationResult | null = null;
    if (args.chemicalPairs && args.chemicalPairs.length > 0) {
      chemistry = evaluateMaterialChemistry(
        args.chemicalPairs,
        args.verifiedSceneTags ? new Set(args.verifiedSceneTags) : undefined,
      );
    }

    let fallTrauma: FallTraumaResult | null = null;
    if (args.freefallHeightMeters !== undefined && args.freefallHeightMeters > 0) {
      fallTrauma = simulateFallTrauma({
        heightMeters: args.freefallHeightMeters,
        surface: args.freefallSurface ?? 'STONE',
        brakingFraction: args.freefallBrakingFraction,
      });
    }

    const allowed = claimCheck.allowed && (manaSimulation === null || manaSimulation.allowed);
    return {
      allowed,
      claimCheck,
      manaSimulation,
      chemistry,
      fallTrauma,
    };
  }

  /**
   * Primitive 4: Server-owned CSPRNG roll (Node `crypto.randomInt`) for Blades-in-the-Dark resolution.
   * LLM NEVER rolls its own dice!
   */
  async roll_csprng(args: RollCsprngArgs): Promise<CsprngRollRecord> {
    if (args.effect === 'ZERO') {
      return {
        dice: [1],
        highest: 1,
        tacticalMod: 0,
        outcomeTier: 'FAILURE',
      };
    }

    const clampedMod = Math.max(-3, Math.min(3, Math.trunc(args.tacticalMod)));
    const bucketBaseDice: Record<ActorStatBucket, number> = {
      POOR: 1,
      AVERAGE: 2,
      SKILLED: 3,
      MASTER: 4,
    };
    const rawPool = bucketBaseDice[args.actorStatBucket] + clampedMod;
    const isZeroDiceDisadvantage = rawPool <= 0;
    const diceCount = isZeroDiceDisadvantage ? 2 : Math.min(6, rawPool);

    const dice: number[] = [];
    for (let i = 0; i < diceCount; i++) {
      dice.push(randomInt(1, 7)); // Cryptographically secure uniform [1..6]
    }

    const effectiveRoll = isZeroDiceDisadvantage ? Math.min(...dice) : Math.max(...dice);
    const sixCount = dice.filter((d) => d === 6).length;

    let outcomeTier: OutcomeTier;
    if (!isZeroDiceDisadvantage && sixCount >= 2) {
      outcomeTier = 'CRIT_SUCCESS';
    } else if (effectiveRoll === 6) {
      outcomeTier = 'FULL_SUCCESS';
    } else if (effectiveRoll >= 4) {
      outcomeTier = 'PARTIAL_SUCCESS';
    } else {
      outcomeTier = 'FAILURE';
    }

    return {
      dice,
      highest: effectiveRoll,
      tacticalMod: clampedMod,
      outcomeTier,
    };
  }

  /**
   * Primitive 5: Validate `StateDiffPatch` (18 canonical opcodes + invariants),
   * commit atomically via repository ports, and seal `VerdictAuditRecord`.
   */
  async propose_state_diff(args: ProposeStateDiffArgs): Promise<CommitStateDiffResult> {
    const [room, adjacentEdges, presentPlayersList, presentNpcsList] = await Promise.all([
      this.deps.worldRepo.getNodeById(args.roomId),
      this.deps.worldRepo.getEdgesFrom(args.roomId),
      this.deps.playerRepo.listByNode(args.roomId),
      this.deps.npcRepo.listByNode(args.roomId, true),
    ]);

    if (!room) {
      throw new Error(`Room not found: ${args.roomId}`);
    }

    const presentPlayers = new Map(presentPlayersList.map((p) => [p.id, p]));
    const presentNpcs = new Map(presentNpcsList.map((n) => [n.id, n]));
    const physicsEntries = await Promise.all(
      presentPlayersList.map(async (p) => [p.id, await this.deps.playerRepo.getHiddenPhysics(p.id)] as const),
    );
    const playerPhysics = new Map<string, PlayerHiddenPhysics>();
    for (const [pid, phys] of physicsEntries) {
      if (phys) playerPhysics.set(pid, phys);
    }

    const allProps = [...extractPropsFromRoomNode(room), ...(args.rawProps ?? [])];
    const roomProps = new Map<string, RoomPropView>(
      allProps.map((p) => [p.propId, { propId: p.propId, name: p.name, tags: [...p.tags] }]),
    );

    const validationCtx: StateDiffValidationContext = {
      room,
      adjacentEdges,
      presentPlayers,
      playerPhysics,
      presentNpcs,
      roomProps,
      actingPlayerId: args.actingPlayerId,
      outcomeTier: args.outcomeTier,
      position: args.position ?? undefined,
      effect: args.effect ?? undefined,
    };

    const patch: StateDiffPatch = {
      patchId: `patch_${args.turnId}`,
      turnId: args.turnId,
      roomId: args.roomId,
      expectedRoomEpoch: room.roomEpoch,
      lane: args.lane,
      ops: args.ops,
    };

    return commitValidatedStateDiff(
      {
        patch,
        validationCtx,
        tickBatchId: args.turnId,
        actorIds: args.actorIds,
        rawInputsJson: args.rawInputsJson,
        intentJson: args.intentJson,
        conservationCheck: args.conservationCheck,
        position: args.position,
        effect: args.effect,
        csprngRoll: args.csprngRoll,
        llmCostMicroUsd: args.llmCostMicroUsd,
        totalLatencyMs: args.totalLatencyMs,
      },
      {
        worldRepo: this.deps.worldRepo,
        playerRepo: this.deps.playerRepo,
        npcRepo: this.deps.npcRepo,
        uniqueRepo: this.deps.uniqueRepo,
        auditRepo: this.deps.auditRepo,
        clock: this.deps.clock,
      },
    );
  }

  /** Primitive 6: Propose, verify conservation, and freeze a novel physical phenomenon into canon. */
  async record_precedent(args: RecordPrecedentArgs): Promise<PrecedentRecord> {
    const proposed = await this.deps.precedentEngine.proposePrecedent({
      precedentCode: args.precedentCode,
      title: args.title,
      axiomCodes: args.axiomCodes,
      phenomenonDescription: args.phenomenonDescription,
      conservationFormula: args.conservationFormula,
      discovererPlayerId: args.discovererPlayerId,
      discoveredAtNodeId: args.discoveredAtNodeId,
      fastPathCandidate: args.compiledRule ?? null,
    });

    return this.deps.precedentEngine.verifyAndFreezePrecedent({
      precedentId: proposed.id,
      conservationPassed: args.conservationPassed,
      compiledRule: args.compiledRule,
    });
  }

  /**
   * Batched Multi-Tool Calling (D15 Optimization #2):
   * Executes multiple independent read/verification tool calls in parallel (`Promise.all`)
   * as ONE single tool round against the BudgetCircuitBreaker.
   */
  async executeBatch(
    calls: readonly BatchedToolCall[],
    budget: TurnExecutionBudgetState,
  ): Promise<BatchedToolResult[]> {
    this.circuitBreaker.assertCanRunAnotherRound(budget);
    const results = await Promise.all(
      calls.map(async (call): Promise<BatchedToolResult> => {
        switch (call.tool) {
          case 'inspect_state':
            return { id: call.id, tool: call.tool, result: await this.inspect_state(call.args) };
          case 'query_precedents':
            return { id: call.id, tool: call.tool, result: await this.query_precedents(call.args) };
          case 'verify_conservation':
            return { id: call.id, tool: call.tool, result: await this.verify_conservation(call.args) };
          case 'roll_csprng':
            return { id: call.id, tool: call.tool, result: await this.roll_csprng(call.args) };
        }
      }),
    );
    this.circuitBreaker.recordToolRound(budget, 0);
    return results;
  }
}

function slugifyPropKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function extractPropsFromRoomNode(room: WorldNode): RawSceneProp[] {
  const props: RawSceneProp[] = [];
  const seenKeys = new Set<string>();

  const rawStructured = room.skinJson['props'];
  if (Array.isArray(rawStructured)) {
    for (const item of rawStructured) {
      if (item && typeof item === 'object' && 'propId' in item && 'name' in item) {
        const obj = item as Record<string, unknown>;
        const propId = String(obj['propId']).trim();
        const name = String(obj['name']).trim();
        const idSlug = slugifyPropKey(propId);
        const nameSlug = slugifyPropKey(name);
        seenKeys.add(propId);
        if (idSlug) seenKeys.add(idSlug);
        if (nameSlug) seenKeys.add(nameSlug);
        seenKeys.add(name.toLowerCase());
        props.push({
          propId,
          name,
          tags: Array.isArray(obj['tags']) ? obj['tags'].map(String) : [],
          userAuthoredText: typeof obj['userAuthoredText'] === 'string' ? obj['userAuthoredText'] : null,
          bioText: typeof obj['bioText'] === 'string' ? obj['bioText'] : null,
        });
      }
    }
  }

  // Fallback interop with `@pjow/world-lod` rooms that populate `skinJson.visibleProps: string[]`
  // Deduplicates cleanly against structured `skinJson.props` by propId, slug, and name.
  const rawVisible = room.skinJson['visibleProps'];
  if (Array.isArray(rawVisible)) {
    for (let i = 0; i < rawVisible.length; i++) {
      const entry = rawVisible[i];
      if (typeof entry !== 'string' || entry.trim().length === 0) continue;
      const trimmed = entry.trim();
      const slug = slugifyPropKey(trimmed);
      const propId = slug || `visible_prop_${i}`;
      if (seenKeys.has(propId) || (slug && seenKeys.has(slug)) || seenKeys.has(trimmed.toLowerCase())) {
        continue;
      }
      seenKeys.add(propId);
      if (slug) seenKeys.add(slug);
      seenKeys.add(trimmed.toLowerCase());
      props.push({
        propId,
        name: trimmed,
        tags: [],
      });
    }
  }

  return props;
}
