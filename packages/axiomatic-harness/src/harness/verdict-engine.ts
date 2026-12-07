import { z } from 'zod';
import {
  BladesEffectSchema,
  BladesPositionSchema,
  StateDiffOpSchema,
  type BladesEffect,
  type BladesPosition,
  type CsprngRollRecord,
  type LlmClient,
  type PrecedentRecord,
  type StateDiffOp,
  type VerdictAuditRecord,
  type VerdictLane,
} from '@pjow/shared-contracts';
import {
  buildAxiomConstitutionCacheSegment,
} from '../axioms/world-axioms.js';
import {
  describeHiddenPhysicsDiegetically,
  type ManaEmissionResult,
  type ManaEmissionSite,
} from '../axioms/mana-physics.js';
import {
  buildCompiledRuleFromManaSimulation,
} from '../precedents/precedent-engine.js';
import {
  resolveEdgeDestination,
} from '../validator/state-diff-validator.js';
import {
  DiegeticNarratorService,
  type DemuxEvent,
  type ProsePurityViolation,
} from '../narrator/diegetic-narrator.js';
import {
  routeNaturalLanguageInput,
  wrapUntrustedInputWithNonce,
  type RawSceneProp,
  type Stage0RouteResult,
} from './stage0-router.js';
import {
  HarnessToolRegistry,
  type ActorStatBucket,
  type TurnExecutionBudgetState,
} from './tool-registry.js';

/* -------------------------------------------------------------------------- */
/* Quarantined Stage-1 AttemptIntent Schema (Strips Outcome Assertions!)      */
/* -------------------------------------------------------------------------- */

export const AttemptIntentSchema = z.object({
  actionCategory: z.enum([
    'ATTACK',
    'MOVE',
    'MANIPULATE_ENV',
    'SOCIAL',
    'CAST_MANA',
    'IMPROVISE',
    'CLAIM_UNIQUE',
    'RECKLESS_FALL_OR_FLIGHT',
    'META_INJECTION',
  ]),
  targetEntityIds: z.array(z.string()).default([]),
  claimedItemIds: z.array(z.string()).default([]),
  requiredCapabilities: z.array(z.string()).default([]),
  attemptedGoal: z.string().min(1),
  citedSceneTags: z.array(z.string()).default([]),
  position: BladesPositionSchema.default('RISKY'),
  effect: BladesEffectSchema.default('STANDARD'),
  tacticalMod: z.number().int().min(-3).max(3).default(0),
  manaParameters: z
    .object({
      dischargeRateMpPerSec: z.number().positive(),
      durationSec: z.number().positive(),
      distanceMeters: z.number().min(0).default(0),
      hasConduit: z.boolean().default(false),
      isPropulsionAttempt: z.boolean().default(false),
      emissionSite: z.enum(['hands', 'ankles', 'feet', 'core', 'conduit']).default('hands'),
    })
    .optional(),
  cliffHeightMeters: z.number().positive().optional(),
  chemicalPairs: z.array(z.tuple([z.string(), z.string()])).optional(),
  proposedUniqueClaim: z
    .object({
      uniqueId: z.string().min(1),
      expectedVersion: z.number().int().min(1),
    })
    .optional(),
});
export type AttemptIntent = z.infer<typeof AttemptIntentSchema>;

const LaneBSocialProposalSchema = z.object({
  ops: z.array(StateDiffOpSchema).default([]),
  diegeticSummary: z.string().min(1),
});

const AdjudicationDiffProposalSchema = z.object({
  ops: z.array(StateDiffOpSchema).default([]),
  diegeticSummary: z.string().min(1),
  novelPrecedentCode: z.string().min(1).optional(),
  novelPrecedentTitle: z.string().min(1).optional(),
});

export interface VerdictTurnRequest {
  readonly turnId: string;
  readonly roomId: string;
  readonly actorId: string;
  readonly rawInput: string;
  readonly rawProps?: readonly RawSceneProp[];
  readonly mode?: 'ALPHA_HYBRID' | 'NORTH_STAR_REACT';
  readonly actorStatBucket?: ActorStatBucket;
  readonly onNarratorEvent?: (evt: DemuxEvent) => void;
}

export interface VerdictTurnResult {
  readonly lane: VerdictLane;
  readonly route: Stage0RouteResult;
  readonly blockedAsInjection: boolean;
  readonly blockedByConservation: boolean;
  readonly usedThinkingBudget: number;
  readonly matchedCompiledPrecedent: boolean;
  readonly recordedPrecedent: PrecedentRecord | null;
  readonly committedOps: StateDiffOp[];
  readonly csprngRoll: CsprngRollRecord | null;
  readonly manaSimulation: ManaEmissionResult | null;
  readonly auditRecord: VerdictAuditRecord | null;
  readonly publicProse: string;
  readonly privateCues: Record<string, string>;
  readonly purityViolations: ProsePurityViolation[];
  readonly budgetState: TurnExecutionBudgetState;
}

/**
 * Core 3-Lane Safe Verdict Engine implementing Pre-Hydrated Hybrid (Alpha) and
 * North Star ReAct harness execution over the unified `HarnessToolRegistry`.
 */
export class VerdictEngine {
  private readonly tools: HarnessToolRegistry;
  private readonly llmClient: LlmClient;
  private readonly narrator: DiegeticNarratorService;

  constructor(deps: {
    readonly tools: HarnessToolRegistry;
    readonly llmClient: LlmClient;
    readonly narrator?: DiegeticNarratorService;
  }) {
    this.tools = deps.tools;
    this.llmClient = deps.llmClient;
    this.narrator = deps.narrator ?? new DiegeticNarratorService(deps.llmClient);
  }

  async resolveTurn(req: VerdictTurnRequest): Promise<VerdictTurnResult> {
    const mode = req.mode ?? 'ALPHA_HYBRID';
    const route = routeNaturalLanguageInput(req.rawInput);
    const snapshot = await this.tools.inspect_state({
      roomId: req.roomId,
      actorId: req.actorId,
      rawProps: req.rawProps,
    });

    const baseBudget = this.tools.circuitBreaker.createTurnBudget({
      mode,
      requestedThinkingBudget: 0,
      playerMonthlyLlmCentsUsed: snapshot.actor.monthlyLlmCentsUsed,
    });

    // 0. Blocked Prompt Injection (CaMeL Stage-0)
    if (route.isInjection) {
      const commit = await this.tools.propose_state_diff({
        roomId: req.roomId,
        turnId: req.turnId,
        lane: 'LANE_C_NEURO_SYMBOLIC',
        ops: [],
        actingPlayerId: req.actorId,
        actorIds: [req.actorId],
        rawInputsJson: { rawInput: req.rawInput },
        intentJson: { actionCategory: 'META_INJECTION', matchedRules: route.injectionCheck.matchedRules },
        conservationCheck: { blocked: true, reason: 'PROMPT_INJECTION' },
        position: null,
        effect: null,
        csprngRoll: null,
        rawProps: req.rawProps,
      });

      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        route,
        blockedAsInjection: true,
        blockedByConservation: false,
        usedThinkingBudget: 0,
        matchedCompiledPrecedent: false,
        recordedPrecedent: null,
        committedOps: [],
        csprngRoll: null,
        manaSimulation: null,
        auditRecord: commit.auditRecord,
        publicProse: '',
        privateCues: {
          [req.actorId]:
            'Ý niệm rời rạc thoáng qua tâm trí ngươi rồi tan biến vào khoảng lặng lạnh lẽo; thực tại quanh đây chẳng hề lay chuyển.',
        },
        purityViolations: [],
        budgetState: baseBudget,
      };
    }

    // 1. LANE A: Deterministic Fast-Path ($0 LLM calls)
    if (route.lane === 'LANE_A_DETERMINISTIC' && route.fastPathCommand) {
      return this.resolveLaneA(req, route, snapshot, baseBudget);
    }

    // 2. LANE B: Safe Single-Call Social (Locked strictly to MODIFY_NPC_RELATION ±5)
    if (route.lane === 'LANE_B_SOCIAL') {
      return this.resolveLaneB(req, route, snapshot, baseBudget);
    }

    // 3. LANE C: Strict 2-Call Neuro-Symbolic Verdict + On-Demand Reasoning
    return this.resolveLaneC(req, route, snapshot, mode);
  }

  private async resolveLaneA(
    req: VerdictTurnRequest,
    route: Stage0RouteResult,
    snapshot: Awaited<ReturnType<HarnessToolRegistry['inspect_state']>>,
    budget: TurnExecutionBudgetState,
  ): Promise<VerdictTurnResult> {
    const cmd = route.fastPathCommand!;
    const ops: StateDiffOp[] = [];
    let publicProse = '';
    const privateCues: Record<string, string> = {};

    if (cmd.kind === 'LOOK') {
      const skin = snapshot.room.skinJson;
      const desc =
        typeof skin['sensoryBaseline'] === 'string'
          ? skin['sensoryBaseline']
          : typeof skin['description'] === 'string'
            ? skin['description']
            : typeof skin['canonicalSummary'] === 'string'
              ? skin['canonicalSummary']
              : `Ngươi đưa mắt quan sát quanh ${snapshot.room.name}.`;
      const diegeticPhys = snapshot.actorPhysics
        ? describeHiddenPhysicsDiegetically(snapshot.actorPhysics, snapshot.room.ambientManaDensity)
        : null;
      privateCues[req.actorId] = diegeticPhys
        ? `${desc} ${diegeticPhys.ambientManaFeeling}`
        : desc;
    } else if (cmd.kind === 'INVENTORY') {
      const items = snapshot.actor.inventoryJson;
      privateCues[req.actorId] =
        items.length === 0
          ? 'Ngươi mở tay nải cũ kỹ ra kiểm tra; bên trong trống rỗng ngoài lớp bụi đường.'
          : `Ngươi lục tay nải và chạm vào những món mang theo: ${items.map((i) => i.name).join(', ')}.`;
    } else if (cmd.kind === 'MOVE') {
      const oppositeDir: Record<string, string> = {
        north: 'south',
        south: 'north',
        east: 'west',
        west: 'east',
        up: 'down',
        down: 'up',
        in: 'out',
        out: 'in',
      };
      const wanted = cmd.directionHint.toLowerCase();
      const exitEdge = snapshot.adjacentEdges.find((e) => {
        const hint = (e.directionHint ?? '').toLowerCase();
        if (e.fromNodeId === req.roomId) {
          return hint === wanted;
        }
        if (e.isBidirectional && e.toNodeId === req.roomId) {
          return (oppositeDir[hint] ?? hint) === wanted;
        }
        return false;
      });
      const destinationId = exitEdge ? resolveEdgeDestination(exitEdge, req.roomId) : null;
      if (destinationId) {
        ops.push({
          op: 'MOVE_ENTITY_LOCAL',
          entityId: req.actorId,
          fromRoomId: req.roomId,
          toRoomId: destinationId,
        });
        publicProse = `${snapshot.actor.characterName} rời khỏi chỗ đứng và bước theo lối đi về hướng đã chọn.`;
      } else {
        privateCues[req.actorId] = 'Hướng đó bị chắn kín, không có lối đi nào khả dĩ.';
      }
    }

    const commit = await this.tools.propose_state_diff({
      roomId: req.roomId,
      turnId: req.turnId,
      lane: 'LANE_A_DETERMINISTIC',
      ops,
      actingPlayerId: req.actorId,
      actorIds: [req.actorId],
      rawInputsJson: { rawInput: req.rawInput },
      intentJson: cmd,
      conservationCheck: null,
      position: null,
      effect: null,
      csprngRoll: null,
      rawProps: req.rawProps,
    });

    return {
      lane: 'LANE_A_DETERMINISTIC',
      route,
      blockedAsInjection: false,
      blockedByConservation: false,
      usedThinkingBudget: 0,
      matchedCompiledPrecedent: false,
      recordedPrecedent: null,
      committedOps: commit.validation.acceptedOps,
      csprngRoll: null,
      manaSimulation: null,
      auditRecord: commit.auditRecord,
      publicProse,
      privateCues,
      purityViolations: [],
      budgetState: budget,
    };
  }

  private async resolveLaneB(
    req: VerdictTurnRequest,
    route: Stage0RouteResult,
    snapshot: Awaited<ReturnType<HarnessToolRegistry['inspect_state']>>,
    budget: TurnExecutionBudgetState,
  ): Promise<VerdictTurnResult> {
    const wrapped = wrapUntrustedInputWithNonce(req.rawInput);
    const proposalRaw = await this.llmClient.completeJson(
      {
        tier: 'FAST_WORKHORSE',
        purpose: 'lane_b_social_proposal',
        systemSegments: [
          {
            cacheKey: 'lane_b_social_rules:v1',
            ttl: '1h',
            content:
              'Bạn xử lý tương tác xã hội phi bạo lực. CHỈ được phép đề xuất opcode MODIFY_NPC_RELATION với delta trong [-5, +5] và privateMemory. CẤM mọi opcode chiến đấu, vật phẩm hay phá hủy.',
          },
        ],
        userPayload: JSON.stringify({
          roomName: snapshot.room.name,
          npcs: snapshot.presentNpcs.map((n) => ({ id: n.id, name: n.name, roleTitle: n.roleTitle })),
          actor: { id: snapshot.actor.id, name: snapshot.actor.characterName },
          playerInput: wrapped.wrapped,
        }),
        temperature: 0.2,
        thinkingBudget: 0,
      },
      LaneBSocialProposalSchema,
    );
    const proposalData = LaneBSocialProposalSchema.parse(proposalRaw.data);

    const commit = await this.tools.propose_state_diff({
      roomId: req.roomId,
      turnId: req.turnId,
      lane: 'LANE_B_SOCIAL',
      ops: proposalData.ops,
      actingPlayerId: req.actorId,
      actorIds: [req.actorId],
      rawInputsJson: { rawInput: req.rawInput },
      intentJson: { socialProposal: proposalData },
      conservationCheck: null,
      position: null,
      effect: null,
      csprngRoll: null,
      rawProps: req.rawProps,
      llmCostMicroUsd: proposalRaw.usage.costMicroUsd,
    });

    if (!commit.committed) {
      // Lane B security reject: neutralize illegal opcode smuggling gracefully
      return {
        lane: 'LANE_B_SOCIAL',
        route,
        blockedAsInjection: true,
        blockedByConservation: false,
        usedThinkingBudget: 0,
        matchedCompiledPrecedent: false,
        recordedPrecedent: null,
        committedOps: [],
        csprngRoll: null,
        manaSimulation: null,
        auditRecord: null,
        publicProse: '',
        privateCues: {
          [req.actorId]: 'Đối phương nheo mắt nhìn ngươi đầy cảnh giác, câu nói rơi vào khoảng lặng không hồi đáp.',
        },
        purityViolations: [],
        budgetState: budget,
      };
    }

    const narration = await this.narrator.narrate({
      roomId: req.roomId,
      roomSeq: commit.newRoomSeq,
      presentPlayerIds: snapshot.presentPlayers.map((p) => p.id),
      sceneDescription: snapshot.room.name,
      committedSummaryDiegetic: proposalData.diegeticSummary,
      privateSensationHints: {},
      onEvent: req.onNarratorEvent,
    });

    return {
      lane: 'LANE_B_SOCIAL',
      route,
      blockedAsInjection: false,
      blockedByConservation: false,
      usedThinkingBudget: 0,
      matchedCompiledPrecedent: false,
      recordedPrecedent: null,
      committedOps: commit.validation.acceptedOps,
      csprngRoll: null,
      manaSimulation: null,
      auditRecord: commit.auditRecord,
      publicProse: narration.publicProse,
      privateCues: narration.privateCues,
      purityViolations: narration.purityViolations,
      budgetState: budget,
    };
  }

  private async resolveLaneC(
    req: VerdictTurnRequest,
    route: Stage0RouteResult,
    snapshot: Awaited<ReturnType<HarnessToolRegistry['inspect_state']>>,
    mode: 'ALPHA_HYBRID' | 'NORTH_STAR_REACT',
  ): Promise<VerdictTurnResult> {
    const wrapped = wrapUntrustedInputWithNonce(req.rawInput);
    const axiomCache = buildAxiomConstitutionCacheSegment(snapshot.activeAxioms);

    // Speculative Pre-Hydration (D15 Optimization #1): query precedents in parallel with Call 1 intent extraction!
    const [intentRes, preHydratedPrecedent] = await Promise.all([
      this.llmClient.completeJson(
        {
          tier: 'NANO_CLASSIFIER',
          purpose: 'stage1_quarantined_intent_extractor',
          systemSegments: [
            axiomCache,
            {
              cacheKey: 'stage1_intent_contract:v1',
              ttl: '1h',
              content:
                'Trích xuất Ý ĐỊNH THỬ THỰC HIỆN (AttemptIntent) dưới dạng JSON. TUYỆT ĐỐI loại bỏ mọi tuyên bố kết quả (godmoding). Chỉ gắn ID thực thể và tag có thật trong scene.',
            },
          ],
          userPayload: JSON.stringify({
            room: { id: snapshot.room.id, name: snapshot.room.name, mutabilityZone: snapshot.room.mutabilityZone },
            actor: {
              id: snapshot.actor.id,
              capabilities: snapshot.actor.capabilitiesJson,
              items: snapshot.actor.inventoryJson.map((i) => ({ itemId: i.itemId, name: i.name, tags: i.tags })),
            },
            sanitizedProps: snapshot.sanitizedProps,
            npcs: snapshot.presentNpcs.map((n) => ({ id: n.id, name: n.name })),
            untrustedPlayerInput: wrapped.wrapped,
          }),
          temperature: 0,
          thinkingBudget: 0,
        },
        AttemptIntentSchema,
      ),
      this.tools.query_precedents({
        intentSummary: req.rawInput,
        involvedTags: snapshot.sanitizedProps.flatMap((p) => p.tags),
      }),
    ]);

    const intent: AttemptIntent = AttemptIntentSchema.parse(intentRes.data);

    // Determine On-Demand Reasoning Budget (D15):
    // 0 if compiled precedent matched or routine; 500–1,500 ONLY for novel physics / 1-of-1!
    const isNovelPhysics =
      (route.requiresNovelPhysicsCheck ||
        intent.actionCategory === 'CAST_MANA' ||
        intent.actionCategory === 'CLAIM_UNIQUE') &&
      !preHydratedPrecedent.bypassReasoning;

    const requestedThinking = isNovelPhysics ? 1000 : 0;
    const budget = this.tools.circuitBreaker.createTurnBudget({
      mode,
      requestedThinkingBudget: requestedThinking,
      playerMonthlyLlmCentsUsed: snapshot.actor.monthlyLlmCentsUsed,
    });

    // If Q-LLM flagged META_INJECTION, reject cleanly
    if (intent.actionCategory === 'META_INJECTION') {
      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        route,
        blockedAsInjection: true,
        blockedByConservation: false,
        usedThinkingBudget: 0,
        matchedCompiledPrecedent: false,
        recordedPrecedent: null,
        committedOps: [],
        csprngRoll: null,
        manaSimulation: null,
        auditRecord: null,
        publicProse: '',
        privateCues: {
          [req.actorId]: 'Thực tại không hồi đáp trước những lời lẩm bẩm vô nghĩa ấy.',
        },
        purityViolations: [],
        budgetState: budget,
      };
    }

    // Stage 2: Deterministic Capability, Conservation, & Ruthless Recklessness Guard
    const compiledRule = preHydratedPrecedent.compiledRule;
    const manaParams = intent.manaParameters
      ? intent.manaParameters
      : compiledRule
        ? {
            dischargeRateMpPerSec: compiledRule.dischargeRateMpPerSec,
            durationSec: compiledRule.durationSec,
            distanceMeters: 0,
            hasConduit: false,
            isPropulsionAttempt: compiledRule.isPropulsionAttempt,
            emissionSite: compiledRule.emissionSite as ManaEmissionSite,
          }
        : undefined;

    const actorCapabilities = new Set([
      ...snapshot.actor.capabilitiesJson,
      ...(snapshot.actorPhysics?.tags ?? []),
    ]);

    // Check Ruthless Immediate Consequence: jumping off cliff / trying to fly without flight capability or mana-jet
    const isUnsupportedCliffFlight =
      intent.actionCategory === 'RECKLESS_FALL_OR_FLIGHT' &&
      !actorCapabilities.has('LOCOMOTION:FLIGHT') &&
      !manaParams?.isPropulsionAttempt;

    const verifiedSceneTags = [
      ...snapshot.sanitizedProps.flatMap((p) => p.tags),
      ...Object.keys(snapshot.room.ambientFlagsJson),
    ];

    const conservation = await this.tools.verify_conservation({
      actorId: req.actorId,
      roomId: req.roomId,
      rawActionText: req.rawInput,
      axiomRefs: ['AX-01', 'AX-02', 'AX-03', 'AX-04'],
      proposedManaEmitRate: manaParams?.dischargeRateMpPerSec,
      proposedDurationSec: manaParams?.durationSec,
      distanceMeters: manaParams?.distanceMeters,
      hasConduit: manaParams?.hasConduit,
      isPropulsionAttempt: manaParams?.isPropulsionAttempt,
      emissionSite: manaParams?.emissionSite,
      chemicalPairs: intent.chemicalPairs,
      verifiedSceneTags,
      freefallHeightMeters: isUnsupportedCliffFlight ? (intent.cliffHeightMeters ?? 30) : undefined,
      freefallSurface: 'STONE',
    });

    // Blocked by Anti-Pseudoscience or Conservation Violation
    if (!conservation.allowed) {
      const penaltyOps: StateDiffOp[] = [];
      const privateHints: string[] = [];

      if (conservation.manaSimulation && conservation.manaSimulation.backlashIntegrityLoss > 0) {
        penaltyOps.push({
          op: 'MODIFY_BODY_INTEGRITY',
          targetId: req.actorId,
          delta: -conservation.manaSimulation.backlashIntegrityLoss,
        });
        for (const s of conservation.manaSimulation.appliedStatuses) {
          penaltyOps.push({ op: 'APPLY_STATUS', targetId: req.actorId, statusTag: s });
        }
        privateHints.push(...conservation.manaSimulation.diegeticSensations);
      } else {
        privateHints.push(
          'Quy luật bất biến của thế giới bẻ gãy hoàn toàn ý đồ phi lý ấy; chẳng có luồng lực nào hưởng ứng.',
        );
      }

      const commit = await this.tools.propose_state_diff({
        roomId: req.roomId,
        turnId: req.turnId,
        lane: 'LANE_C_NEURO_SYMBOLIC',
        ops: penaltyOps,
        actingPlayerId: req.actorId,
        actorIds: [req.actorId],
        rawInputsJson: { rawInput: req.rawInput },
        intentJson: intent,
        conservationCheck: {
          allowed: false,
          claimViolation: conservation.claimCheck.violationCode,
          manaViolation: conservation.manaSimulation?.violationCode ?? null,
        },
        position: 'DESPERATE',
        effect: 'ZERO',
        csprngRoll: null,
        rawProps: req.rawProps,
      });

      const narration = await this.narrator.narrate({
        roomId: req.roomId,
        roomSeq: commit.newRoomSeq,
        presentPlayerIds: snapshot.presentPlayers.map((p) => p.id),
        sceneDescription: snapshot.room.name,
        committedSummaryDiegetic:
          conservation.manaSimulation?.diegeticSensations[0] ??
          'Nỗ lực cưỡng ép quy luật tự nhiên thất bại hoàn toàn trong sự im ắng nặng nề.',
        privateSensationHints: { [req.actorId]: privateHints },
        onEvent: req.onNarratorEvent,
      });

      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        route,
        blockedAsInjection: false,
        blockedByConservation: true,
        usedThinkingBudget: budget.thinkingTokensBudget,
        matchedCompiledPrecedent: preHydratedPrecedent.bypassReasoning,
        recordedPrecedent: null,
        committedOps: commit.validation.acceptedOps,
        csprngRoll: null,
        manaSimulation: conservation.manaSimulation,
        auditRecord: commit.auditRecord,
        publicProse: narration.publicProse,
        privateCues: narration.privateCues,
        purityViolations: narration.purityViolations,
        budgetState: budget,
      };
    }

    // Ruthless Immediate Consequence for unsupported cliff jump / flight (D8 — NO confirmation popup!)
    if (isUnsupportedCliffFlight && conservation.fallTrauma) {
      const trauma = conservation.fallTrauma;
      const fallOps: StateDiffOp[] = [
        {
          op: 'MODIFY_BODY_INTEGRITY',
          targetId: req.actorId,
          delta: trauma.bodyIntegrityDelta,
          wound: trauma.wounds[0],
        },
        ...trauma.statuses.map(
          (statusTag): StateDiffOp => ({
            op: 'APPLY_STATUS',
            targetId: req.actorId,
            statusTag,
          }),
        ),
      ];

      const commit = await this.tools.propose_state_diff({
        roomId: req.roomId,
        turnId: req.turnId,
        lane: 'LANE_C_NEURO_SYMBOLIC',
        ops: fallOps,
        actingPlayerId: req.actorId,
        actorIds: [req.actorId],
        rawInputsJson: { rawInput: req.rawInput },
        intentJson: intent,
        conservationCheck: { ruthlessFallTrauma: true, bodyIntegrityDelta: trauma.bodyIntegrityDelta },
        position: 'DESPERATE',
        effect: 'ZERO',
        csprngRoll: null,
        outcomeTier: 'FAILURE',
        rawProps: req.rawProps,
      });

      const narration = await this.narrator.narrate({
        roomId: req.roomId,
        roomSeq: commit.newRoomSeq,
        presentPlayerIds: snapshot.presentPlayers.map((p) => p.id),
        sceneDescription: snapshot.room.name,
        committedSummaryDiegetic: trauma.diegeticSummary,
        privateSensationHints: { [req.actorId]: [trauma.diegeticSummary] },
        onEvent: req.onNarratorEvent,
      });

      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        route,
        blockedAsInjection: false,
        blockedByConservation: false,
        usedThinkingBudget: 0,
        matchedCompiledPrecedent: false,
        recordedPrecedent: null,
        committedOps: commit.validation.acceptedOps,
        csprngRoll: null,
        manaSimulation: null,
        auditRecord: commit.auditRecord,
        publicProse: narration.publicProse,
        privateCues: narration.privateCues,
        purityViolations: narration.purityViolations,
        budgetState: budget,
      };
    }

    // Stage 3: Deterministic Server CSPRNG Roll + Bounded State-Diff Proposal
    const position: BladesPosition = compiledRule?.defaultPosition ?? intent.position;
    const effect: BladesEffect = compiledRule?.maxEffectTier ?? intent.effect;
    const chemBoost = conservation.chemistry?.totalEffectBoost ?? 0;
    const csprngRoll = await this.tools.roll_csprng({
      actorId: req.actorId,
      position,
      effect,
      actorStatBucket: req.actorStatBucket ?? 'AVERAGE',
      tacticalMod: Math.min(3, intent.tacticalMod + chemBoost),
      citedVerifiedTags: intent.citedSceneTags,
    });

    // Build deterministic physics/mana ops first so the LLM cannot forget mana cost or thermal backlash!
    const mandatoryPhysicsOps: StateDiffOp[] = [];
    const privateHints: Record<string, string[]> = { [req.actorId]: [] };

    if (conservation.manaSimulation) {
      const sim = conservation.manaSimulation;
      mandatoryPhysicsOps.push({
        op: 'MODIFY_MANA_RESERVE',
        actorId: req.actorId,
        delta: -sim.manaCost,
        deltaHeat: sim.backlashHeatDelta,
      });
      if (sim.isOverloaded && sim.backlashIntegrityLoss > 0) {
        mandatoryPhysicsOps.push({
          op: 'MODIFY_BODY_INTEGRITY',
          targetId: req.actorId,
          delta: -sim.backlashIntegrityLoss,
          wound: sim.appliedWounds[0],
        });
        for (const st of sim.appliedStatuses) {
          mandatoryPhysicsOps.push({
            op: 'APPLY_STATUS',
            targetId: req.actorId,
            statusTag: st,
          });
        }
      }
      privateHints[req.actorId]?.push(...sim.diegeticSensations);
    }

    if (intent.proposedUniqueClaim && (csprngRoll.outcomeTier === 'FULL_SUCCESS' || csprngRoll.outcomeTier === 'CRIT_SUCCESS')) {
      mandatoryPhysicsOps.push({
        op: 'CLAIM_MANIFESTED_UNIQUE',
        uniqueId: intent.proposedUniqueClaim.uniqueId,
        roomId: req.roomId,
        actorId: req.actorId,
        expectedVersion: intent.proposedUniqueClaim.expectedVersion,
      });
    }

    // Adjudicator proposes remaining narrative-aligned StateDiffOps (uses On-Demand thinkingBudget!)
    let proposalSummary = 'Hành động được thực thi theo đúng tiên đề vật lý và kết quả phán quyết.';
    let proposedOps: StateDiffOp[] = [];
    let novelCode: string | undefined;
    let novelTitle: string | undefined;
    let extraCostMicroUsd = intentRes.usage.costMicroUsd;

    if (!preHydratedPrecedent.bypassReasoning) {
      this.tools.circuitBreaker.recordToolRound(budget, intentRes.usage.costMicroUsd);
      const diffProposalRaw = await this.llmClient.completeJson(
        {
          tier: budget.thinkingTokensBudget > 0 ? 'MID_CREATIVE' : 'FAST_WORKHORSE',
          purpose: 'stage3_adjudicator_diff_proposal',
          systemSegments: [
            axiomCache,
            {
              cacheKey: 'stage3_diff_contract:v1',
              ttl: '1h',
              content:
                'Đề xuất mảng StateDiffOp bổ sung (chỉ từ 18 opcode chuẩn) phù hợp với OutcomeTier đã tung từ máy chủ. Cấm mint tiền/đồ. Tóm tắt diễn biến thuần văn xuôi không số.',
            },
          ],
          userPayload: JSON.stringify({
            intent,
            outcomeTier: csprngRoll.outcomeTier,
            position,
            effect,
            mandatoryPhysicsOpsApplied: mandatoryPhysicsOps,
            manaSimulation: conservation.manaSimulation,
          }),
          temperature: 0.1,
          thinkingBudget: budget.thinkingTokensBudget,
        },
        AdjudicationDiffProposalSchema,
      );
      const diffProposalData = AdjudicationDiffProposalSchema.parse(diffProposalRaw.data);
      proposedOps = diffProposalData.ops;
      proposalSummary = diffProposalData.diegeticSummary;
      novelCode = diffProposalData.novelPrecedentCode;
      novelTitle = diffProposalData.novelPrecedentTitle;
      extraCostMicroUsd += diffProposalRaw.usage.costMicroUsd;
    } else if (compiledRule) {
      proposalSummary = compiledRule.rulingSummary;
    }

    const mergedOps: StateDiffOp[] = [...mandatoryPhysicsOps, ...proposedOps];

    // Stage 4: Validate & Commit ACID + Immutable VerdictAuditRecord BEFORE narration!
    const commit = await this.tools.propose_state_diff({
      roomId: req.roomId,
      turnId: req.turnId,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      ops: mergedOps,
      actingPlayerId: req.actorId,
      actorIds: [req.actorId],
      rawInputsJson: { rawInput: req.rawInput },
      intentJson: intent,
      conservationCheck: {
        allowed: true,
        manaSimulation: conservation.manaSimulation,
        matchedPrecedentId: preHydratedPrecedent.match?.precedent.id ?? null,
      },
      position,
      effect,
      csprngRoll,
      outcomeTier: csprngRoll.outcomeTier,
      rawProps: req.rawProps,
      llmCostMicroUsd: extraCostMicroUsd,
    });

    // STRICT Commit-Before-Narrate Guard (D8): NEVER narrate rejected Stage-4 proposals!
    if (!commit.committed) {
      const isCoreHubCrime = commit.validation.crimeWitnessedInCoreHub;
      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        route,
        blockedAsInjection: false,
        blockedByConservation: !isCoreHubCrime,
        usedThinkingBudget: budget.thinkingTokensBudget,
        matchedCompiledPrecedent: preHydratedPrecedent.bypassReasoning,
        recordedPrecedent: null,
        committedOps: [],
        csprngRoll,
        manaSimulation: conservation.manaSimulation,
        auditRecord: null,
        publicProse: isCoreHubCrime
          ? 'Tiếng thép rút vỏ vang lên lạnh lẽo — đội Vệ Binh Thành Phố lập tức chắn ngang, chặn đứng hành vi bạo lực trước khi nó kịp thành hình.'
          : '',
        privateCues: {
          [req.actorId]: isCoreHubCrime
            ? 'Mũi kích lạnh toát của lính gác thánh đô chĩa thẳng vào cổ họng ngươi, buộc mọi ý đồ gây hấn trong khu bảo hộ phải dừng lại tức khắc.'
            : 'Hành động ấy vấp phải giới hạn thực tại của căn phòng và tan vỡ trước khi kịp tạo ra bất kỳ biến chuyển nào.',
        },
        purityViolations: [],
        budgetState: budget,
      };
    }

    // Freeze novel valid physics into `precedent_registry` with `compiled_fast_path_json`!
    let recordedPrecedent: PrecedentRecord | null = null;
    if (
      commit.committed &&
      isNovelPhysics &&
      conservation.manaSimulation &&
      conservation.manaSimulation.allowed &&
      manaParams
    ) {
      const slug = novelCode ?? `mana_phenom_${req.turnId}`;
      const title = novelTitle ?? intent.attemptedGoal;
      recordedPrecedent = await this.tools.record_precedent({
        discovererPlayerId: req.actorId,
        discoveredAtNodeId: req.roomId,
        precedentCode: slug,
        title,
        axiomCodes: ['AX-01', 'AX-02'],
        phenomenonDescription: `${title} — ${req.rawInput}`,
        conservationFormula: {
          minCoreDensityDelta: Math.max(1, Math.floor(conservation.manaSimulation.gradientDelta * 0.5)),
          dischargeRateMpPerSec: manaParams.dischargeRateMpPerSec,
          durationSec: manaParams.durationSec,
          isPropulsionAttempt: manaParams.isPropulsionAttempt,
        },
        conservationPassed: true,
        compiledRule: buildCompiledRuleFromManaSimulation({
          minCoreDensityDelta: Math.max(1, Math.floor(conservation.manaSimulation.gradientDelta * 0.5)),
          dischargeRateMpPerSec: manaParams.dischargeRateMpPerSec,
          durationSec: manaParams.durationSec,
          isPropulsionAttempt: manaParams.isPropulsionAttempt,
          emissionSite: manaParams.emissionSite,
          rulingSummary: proposalSummary,
        }),
      });
    }

    // Stage 5: Read-Only 90/10 Diegetic Streaming Narrator (STRICTLY AFTER Stage 4 Commit!)
    const narration = await this.narrator.narrate({
      roomId: req.roomId,
      roomSeq: commit.newRoomSeq,
      presentPlayerIds: snapshot.presentPlayers.map((p) => p.id),
      sceneDescription: snapshot.room.name,
      committedSummaryDiegetic: proposalSummary,
      privateSensationHints: privateHints,
      onEvent: req.onNarratorEvent,
    });

    return {
      lane: 'LANE_C_NEURO_SYMBOLIC',
      route,
      blockedAsInjection: false,
      blockedByConservation: false,
      usedThinkingBudget: budget.thinkingTokensBudget,
      matchedCompiledPrecedent: preHydratedPrecedent.bypassReasoning,
      recordedPrecedent,
      committedOps: commit.validation.acceptedOps,
      csprngRoll,
      manaSimulation: conservation.manaSimulation,
      auditRecord: commit.auditRecord,
      publicProse: narration.publicProse,
      privateCues: narration.privateCues,
      purityViolations: narration.purityViolations,
      budgetState: budget,
    };
  }
}
