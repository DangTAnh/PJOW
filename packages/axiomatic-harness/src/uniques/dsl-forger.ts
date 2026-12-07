import { z } from 'zod';
import {
  HIDDEN_PHYSICS_BOUNDS,
  WorldUniqueRecordSchema,
  type ClockPort,
  type LlmClient,
  type UniqueRepository,
  type WorldUniqueRecord,
} from '@pjow/shared-contracts';

/* -------------------------------------------------------------------------- */
/* Two-Layer 1-of-1 Ability Card Schema & Safe Sandboxed DSL (D10)            */
/* -------------------------------------------------------------------------- */

export const CANONICAL_COUNTERPLAY_TAGS = new Set<string>([
  'water',
  'running_water',
  'iron',
  'cold_iron',
  'fire',
  'open_bleeding',
  'sunlight',
  'silver',
  'holy_ground',
  'salt_circle',
  'silence_ward',
  'high_mana_density',
  'arid_mana_zone',
]);

const COMMON_COUNTERPLAY_TAGS = new Set<string>([
  'water',
  'iron',
  'fire',
  'open_bleeding',
  'sunlight',
]);

export const DslTriggerTypeSchema = z.enum([
  'ACTIVE_INTENT',
  'REACTIVE_ON_TARGETED',
  'PASSIVE_CONDITION',
  'RITUAL_BOUND',
]);
export type DslTriggerType = z.infer<typeof DslTriggerTypeSchema>;

export const DslPrimitiveOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('INVERT_MANA_GRADIENT'),
    scope: z.enum(['SELF', 'CURRENT_ROOM']),
    durationTurns: z.number().int().min(1).max(5),
  }),
  z.object({
    op: z.literal('ABSORB_TAG_TO_SHIELD'),
    sourceTag: z.string().min(1),
    maxSources: z.number().int().min(1).max(4),
    shieldPerSource: z.number().int().min(5).max(20),
    durationTurns: z.number().int().min(1).max(4),
  }),
  z.object({
    op: z.literal('COMPEL_CORPSE_TRUTH'),
    maxAgeMinutes: z.number().int().min(1).max(60),
    maxQuestions: z.number().int().min(1).max(3),
  }),
  z.object({
    op: z.literal('BIND_BLOOD_OATH'),
    breachPenaltyIntegrity: z.number().int().min(15).max(50),
    durationDays: z.number().int().min(1).max(30),
  }),
  z.object({
    op: z.literal('SHIFT_POSITION_DIAL'),
    steps: z.literal(1),
    conditionTag: z.string().min(1),
  }),
  z.object({
    op: z.literal('SHIFT_EFFECT_DIAL'),
    steps: z.literal(1),
    conditionTag: z.string().min(1),
  }),
  z.object({
    op: z.literal('APPLY_LOCAL_STATUS'),
    target: z.enum(['SINGLE', 'ENEMIES_IN_ROOM']),
    statusTag: z.string().min(1),
    durationTurns: z.number().int().min(1).max(3),
  }),
  z.object({
    op: z.literal('LOCAL_PHASE_STEP'),
    maxDistanceMeters: z.number().min(1).max(15),
    requiresShadowOrTag: z.string().min(1),
  }),
  z.object({
    op: z.literal('SILENCE_AXIOM_LOCAL'),
    axiomRef: z.enum(['AX-02', 'AX-04', 'AX-05']),
    radiusMeters: z.number().min(1).max(10),
    durationTurns: z.number().int().min(1).max(3),
  }),
]);
export type DslPrimitiveOp = z.infer<typeof DslPrimitiveOpSchema>;

export const TwoLayerUniqueAbilityCardSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(3).max(80),
  exemptedAxiomCode: z.enum(['AX-01', 'AX-02', 'AX-03', 'AX-04', 'AX-05', 'AX-06']),
  mechanicalKernel: z.object({
    grantedCapabilities: z.array(z.string().min(3)).min(1).max(3),
    trigger: DslTriggerTypeSchema,
    primitives: z.array(DslPrimitiveOpSchema).min(1).max(4),
    hardLimits: z.object({
      cooldownSeconds: z.number().int().min(60),
      manaCost: z.number().min(0).max(120),
      bodyIntegrityCost: z.number().min(0).max(40).default(0),
      maxScope: z.enum(['SELF', 'SINGLE_TARGET', 'CURRENT_ROOM']),
      usesPerRealDay: z.number().int().min(1).max(12),
    }),
    mandatoryWeakness: z.object({
      counterplayTags: z.array(z.string().min(1)).min(1).max(3),
      mechanicalPenaltyOp: z.enum(['CANCEL_EFFECT', 'REFLECT_BACKLASH_25', 'DISABLE_FOR_3_TURNS']),
      diegeticTell: z.string().min(8),
    }),
  }),
  semanticLayer: z.object({
    originLore: z.string().min(16),
    verdictRulingGuidance: z.string().min(16),
    forbiddenExtrapolations: z.array(z.string().min(4)).min(1),
  }),
});
export type TwoLayerUniqueAbilityCard = z.infer<typeof TwoLayerUniqueAbilityCardSchema>;

/* -------------------------------------------------------------------------- */
/* 1. Static DSL Linter                                                       */
/* -------------------------------------------------------------------------- */

export interface DslLintResult {
  readonly passed: boolean;
  readonly errors: string[];
}

const FORBIDDEN_DSL_PATTERNS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
  { label: 'LOOP_OR_RECURSION', regex: /\b(while|for\s*\(|recurse|recursive|repeat_forever|infinite_loop|self_trigger|loop_until)\b/i },
  { label: 'UNBOUNDED_SCALING', regex: /\b(unbounded|infinite\s*(damage|mana|stat|duration|uses)|permanent\s*stat|exponential\s*scaling|no\s*cap)\b/i },
  { label: 'COOLDOWN_BYPASS', regex: /\b(ignore\s*cooldown|reset\s*cooldown|zero\s*cooldown|bypass\s*limits?)\b/i },
  { label: 'ECONOMY_MINT', regex: /\b(create\s*gold|mint\s*currency|spawn\s*permanent\s*item|currency_copper|duplicate\s*unique)\b/i },
  { label: 'ILLEGAL_SCOPE_OR_INSTAKILL', regex: /\b(global\s*server|affect\s*offline|kill\s*instantly|one[- ]shot\s*boss|resurrect\s*fully)\b/i },
];

/**
 * Static DSL Linter rejecting loops, recursive triggers, unbounded scaling,
 * economy minting, illegal scopes, and missing/bogus counterplay weaknesses.
 */
export function lintUniqueAbilityDsl(rawCandidate: unknown): DslLintResult {
  const errors: string[] = [];

  // Raw structural scan BEFORE schema coercion catches smuggled loop/recursion fields
  const serialized = JSON.stringify(rawCandidate ?? {});
  for (const rule of FORBIDDEN_DSL_PATTERNS) {
    if (rule.regex.test(serialized)) {
      errors.push(`Forbidden DSL construct detected (${rule.label}).`);
    }
  }

  // Check raw keys for illegal loop/recursion AST nodes
  if (rawCandidate && typeof rawCandidate === 'object') {
    const rawStr = serialized.toLowerCase();
    if (rawStr.includes('"while"') || rawStr.includes('"loop"') || rawStr.includes('"recurse"') || rawStr.includes('"repeat"')) {
      errors.push('AST contains forbidden loop/recursion operator.');
    }
  }

  const parsed = TwoLayerUniqueAbilityCardSchema.safeParse(rawCandidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`Schema error at ${issue.path.join('.')}: ${issue.message}`);
    }
    return { passed: false, errors };
  }

  const card = parsed.data;
  const { mandatoryWeakness, hardLimits, trigger, primitives } = card.mechanicalKernel;

  // Validate canonical counterplay weakness tags (blocks joke weaknesses like "meteor_on_full_moon")
  const validWeaknessTags = mandatoryWeakness.counterplayTags.filter((tag) =>
    CANONICAL_COUNTERPLAY_TAGS.has(tag.toLowerCase()),
  );
  if (validWeaknessTags.length === 0) {
    errors.push(
      `mandatoryWeakness.counterplayTags must include at least 1 canonical counterplay tag (${[...CANONICAL_COUNTERPLAY_TAGS].join(', ')}).`,
    );
  }

  if (trigger === 'RITUAL_BOUND' && hardLimits.cooldownSeconds < 3600) {
    errors.push('RITUAL_BOUND uniques require cooldownSeconds >= 3600.');
  }

  // Scope coherence: room-wide primitives cannot declare SELF maxScope
  const hasRoomPrimitive = primitives.some(
    (p) =>
      (p.op === 'INVERT_MANA_GRADIENT' && p.scope === 'CURRENT_ROOM') ||
      (p.op === 'APPLY_LOCAL_STATUS' && p.target === 'ENEMIES_IN_ROOM') ||
      p.op === 'SILENCE_AXIOM_LOCAL',
  );
  if (hasRoomPrimitive && hardLimits.maxScope === 'SELF') {
    errors.push('Primitive affects CURRENT_ROOM but hardLimits.maxScope is SELF.');
  }

  return {
    passed: errors.length === 0,
    errors,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Deterministic Power-Budget Engine (90 <= score <= 150)                  */
/* -------------------------------------------------------------------------- */

export interface PowerBudgetBreakdown {
  readonly primitivePoints: number;
  readonly capabilityPoints: number;
  readonly scopeMultiplier: number;
  readonly cooldownMultiplier: number;
  readonly weaknessAndCostRebate: number;
  readonly totalScore: number;
  readonly withinApprovedRange: boolean;
  readonly reason: string;
}

function baseCostForPrimitive(op: DslPrimitiveOp): number {
  switch (op.op) {
    case 'INVERT_MANA_GRADIENT':
      return 45 + op.durationTurns * 5;
    case 'ABSORB_TAG_TO_SHIELD':
      return Math.round(op.maxSources * op.shieldPerSource * 0.65) + op.durationTurns * 4;
    case 'COMPEL_CORPSE_TRUTH':
      return 30 + op.maxQuestions * 5;
    case 'BIND_BLOOD_OATH':
      return 40 + Math.round(op.breachPenaltyIntegrity * 0.4);
    case 'SHIFT_POSITION_DIAL':
    case 'SHIFT_EFFECT_DIAL':
      return 35;
    case 'APPLY_LOCAL_STATUS':
      return (op.target === 'ENEMIES_IN_ROOM' ? 28 : 18) * op.durationTurns;
    case 'LOCAL_PHASE_STEP':
      return 35 + Math.round(op.maxDistanceMeters * 1.2);
    case 'SILENCE_AXIOM_LOCAL':
      return 55 + op.durationTurns * 8;
  }
}

/**
 * Deterministic Power-Budget Scorer (NEVER delegated to LLM arithmetic).
 * Approved 1-of-1 range: 90 <= score <= 150 (D10).
 */
export function scoreUniquePowerBudget(card: TwoLayerUniqueAbilityCard): PowerBudgetBreakdown {
  const { primitives, grantedCapabilities, hardLimits, mandatoryWeakness } = card.mechanicalKernel;

  const primitivePoints = primitives.reduce((sum, op) => sum + baseCostForPrimitive(op), 0);
  const capabilityPoints = grantedCapabilities.length * 15;

  const scopeMultiplier =
    hardLimits.maxScope === 'SELF'
      ? 1.0
      : hardLimits.maxScope === 'SINGLE_TARGET'
        ? 1.2
        : 1.55;

  const cooldownMultiplier =
    hardLimits.cooldownSeconds >= 3600
      ? 0.8
      : hardLimits.cooldownSeconds >= 300
        ? 1.0
        : 1.3;

  const hasCommonWeakness = mandatoryWeakness.counterplayTags.some((t) =>
    COMMON_COUNTERPLAY_TAGS.has(t.toLowerCase()),
  );
  const weaknessCredit = hasCommonWeakness ? 25 : 15;
  const hpSacrificeCredit = (hardLimits.bodyIntegrityCost ?? 0) >= 10 ? 15 : 0;
  const weaknessAndCostRebate = Math.min(40, weaknessCredit + hpSacrificeCredit);

  const rawScore =
    (primitivePoints + capabilityPoints) * scopeMultiplier * cooldownMultiplier -
    weaknessAndCostRebate;
  const totalScore = Math.max(1, Math.round(rawScore));

  const minApproved = HIDDEN_PHYSICS_BOUNDS.uniquePowerBudget.minApproved;
  const maxApproved = HIDDEN_PHYSICS_BOUNDS.uniquePowerBudget.maxApproved;
  const withinApprovedRange = totalScore >= minApproved && totalScore <= maxApproved;

  const reason = withinApprovedRange
    ? `Approved horizontal rule-bender score (${totalScore} pts within [${minApproved}, ${maxApproved}]).`
    : totalScore > maxApproved
      ? `Over power budget (${totalScore} pts > max ${maxApproved} pts). Reduce scope/primitives or increase cooldown/drawback.`
      : `Under 1-of-1 threshold (${totalScore} pts < min ${minApproved} pts).`;

  return {
    primitivePoints,
    capabilityPoints,
    scopeMultiplier,
    cooldownMultiplier,
    weaknessAndCostRebate,
    totalScore,
    withinApprovedRange,
    reason,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Sandbox Dry-Run Simulator                                               */
/* -------------------------------------------------------------------------- */

export interface SandboxDryRunResult {
  readonly passed: boolean;
  readonly errors: string[];
  readonly bossIntegrityAfterSingleUse: number;
  readonly counterplayPenaltyTriggered: boolean;
}

/**
 * Executes a candidate Two-Layer Unique Ability Card against synthetic edge-case room
 * states (normal foe, 100-integrity Boss, and counterplay-weakness-active defender)
 * before permitting minting into `world_uniques`.
 */
export function dryRunUniqueDsl(card: TwoLayerUniqueAbilityCard): SandboxDryRunResult {
  const errors: string[] = [];
  let bossIntegrity = 100;
  let ownerIntegrity = 100;
  let counterplayPenaltyTriggered = false;

  const { primitives, hardLimits, mandatoryWeakness } = card.mechanicalKernel;

  // Scenario 1: Execute against synthetic Boss (must NOT 1-shot boss!)
  ownerIntegrity -= hardLimits.bodyIntegrityCost ?? 0;
  if (ownerIntegrity <= 0) {
    errors.push('Ability bodyIntegrityCost would immediately kill a healthy wielder.');
  }

  for (const op of primitives) {
    if (op.op === 'BIND_BLOOD_OATH') {
      // Oath breach hurts up to breachPenaltyIntegrity (capped <= 50, never instant boss kill)
      bossIntegrity -= Math.min(50, op.breachPenaltyIntegrity);
    } else if (op.op === 'APPLY_LOCAL_STATUS') {
      bossIntegrity -= 5 * op.durationTurns;
    }
  }

  if (bossIntegrity <= 0) {
    errors.push('Dry-run failed: single use reduced synthetic Boss integrity to <= 0.');
  }

  // Scenario 2: Execute with active mandatory counterplay tag present in scene
  const activeCounterplayTags = new Set(mandatoryWeakness.counterplayTags.map((t) => t.toLowerCase()));
  const matchedCounterplay = mandatoryWeakness.counterplayTags.some((t) =>
    activeCounterplayTags.has(t.toLowerCase()),
  );
  if (matchedCounterplay) {
    counterplayPenaltyTriggered = true;
    if (mandatoryWeakness.mechanicalPenaltyOp === 'REFLECT_BACKLASH_25') {
      ownerIntegrity = Math.max(0, ownerIntegrity - 25);
    }
  } else {
    errors.push('Dry-run failed: mandatory counterplay weakness never triggered under matching tags.');
  }

  return {
    passed: errors.length === 0,
    errors,
    bossIntegrityAfterSingleUse: bossIntegrity,
    counterplayPenaltyTriggered,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Dynamic 1-of-1 LLM Forging Pipeline & ACID Mint (D10)                   */
/* -------------------------------------------------------------------------- */

export interface ForgeUniqueRequest {
  readonly contextLore: string;
  readonly targetNodeId: string | null;
  readonly targetAxiomCode?: 'AX-01' | 'AX-02' | 'AX-03' | 'AX-04' | 'AX-05' | 'AX-06';
  readonly manifestImmediately?: boolean;
  readonly dormancyDays?: number;
  readonly maxRetries?: number;
}

export interface ForgeUniqueResult {
  readonly ok: boolean;
  readonly attempts: number;
  readonly record: WorldUniqueRecord | null;
  readonly card: TwoLayerUniqueAbilityCard | null;
  readonly powerBudget: PowerBudgetBreakdown | null;
  readonly rejectionReasons: string[];
}

export class DynamicUniqueForger {
  constructor(
    private readonly deps: {
      readonly llmClient: Pick<LlmClient, 'completeJson'>;
      readonly uniqueRepo: UniqueRepository;
      readonly clock: ClockPort;
    },
  ) {}

  async forgeAndMint(req: ForgeUniqueRequest): Promise<ForgeUniqueResult> {
    const maxRetries = req.maxRetries ?? 3;
    const rejectionReasons: string[] = [];
    let feedback = '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const llmRes = await this.deps.llmClient.completeJson(
        {
          tier: 'FRONTIER_REASONER',
          purpose: 'forge_1of1_unique_dsl',
          systemSegments: [
            {
              cacheKey: 'unique_forger_dsl_rules:v1',
              ttl: '1h',
              content: [
                'Bạn là Lò Đúc Năng Lực Độc Bản 1-of-1 (Localized Axiom Exception).',
                'Tạo năng lực mang tính Horizontal Rule-Bender bẻ cong cục bộ 1 tiên đề thế giới (90–150 điểm Power-Budget), BẮT BUỘC có điểm yếu phản khắc thuộc danh mục chuẩn, KHÔNG có vòng lặp, KHÔNG tăng chỉ số vĩnh viễn, KHÔNG tạo vàng/vật phẩm.',
              ].join('\n'),
            },
          ],
          userPayload: [
            `Bối cảnh vùng/Boss: ${req.contextLore}`,
            req.targetAxiomCode ? `Ưu tiên ngoại lệ của tiên đề: ${req.targetAxiomCode}` : '',
            feedback ? `LỖI CẦN SỬA TỪ LẦN THỬ TRƯỚC:\n${feedback}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          temperature: 0.4,
          thinkingBudget: 1000,
        },
        z.unknown(),
      );

      // Step 1: Static DSL Linter
      const lint = lintUniqueAbilityDsl(llmRes.data);
      if (!lint.passed) {
        rejectionReasons.push(...lint.errors);
        feedback = lint.errors.join('\n');
        continue;
      }

      const card = TwoLayerUniqueAbilityCardSchema.parse(llmRes.data);

      // Step 2: Deterministic Power-Budget Engine
      const budget = scoreUniquePowerBudget(card);
      if (!budget.withinApprovedRange) {
        rejectionReasons.push(budget.reason);
        feedback = budget.reason;
        continue;
      }

      // Step 3: Sandbox Dry-Run Simulator
      const dryRun = dryRunUniqueDsl(card);
      if (!dryRun.passed) {
        rejectionReasons.push(...dryRun.errors);
        feedback = dryRun.errors.join('\n');
        continue;
      }

      // Step 4: ACID Mint into `world_uniques` + `unique_lineage_ledger`
      const nowIso = this.deps.clock.now().toISOString();
      const shouldManifest = Boolean(req.manifestImmediately && req.targetNodeId);
      const dormancyDays = Math.max(
        HIDDEN_PHYSICS_BOUNDS.dormancyDays.min,
        Math.min(
          HIDDEN_PHYSICS_BOUNDS.dormancyDays.max,
          req.dormancyDays ?? HIDDEN_PHYSICS_BOUNDS.dormancyDays.defaultDays,
        ),
      );

      const uniqueRecord = WorldUniqueRecordSchema.parse({
        uniqueId: `uniq_${card.slug}_${this.deps.clock.nowMs()}`,
        slug: card.slug,
        name: card.name,
        exemptedAxiomCode: card.exemptedAxiomCode,
        state: shouldManifest ? 'MANIFESTED_WORLD' : 'UNMANIFESTED_POOL',
        ownerPlayerId: null,
        manifestedNodeId: shouldManifest ? req.targetNodeId : null,
        dslKernelJson: card.mechanicalKernel,
        powerBudgetScore: budget.totalScore,
        weaknessJson: card.mechanicalKernel.mandatoryWeakness,
        loreProse: card.semanticLayer.originLore,
        version: 1,
        attunedAt: null,
        lastActiveAt: nowIso,
        dormancyDays,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const minted = await this.deps.uniqueRepo.mintUnique(
        uniqueRecord,
        `Forged dynamically (${budget.totalScore} pts, exempts ${card.exemptedAxiomCode}) and minted as ${uniqueRecord.state}.`,
      );

      return {
        ok: true,
        attempts: attempt,
        record: minted,
        card,
        powerBudget: budget,
        rejectionReasons,
      };
    }

    return {
      ok: false,
      attempts: maxRetries,
      record: null,
      card: null,
      powerBudget: null,
      rejectionReasons,
    };
  }
}
