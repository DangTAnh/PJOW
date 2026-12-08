import type { Pool, PoolClient } from 'pg';
import type { GoldenEvalCase, GoldenEvalResult, UniqueState } from '@pjow/protocol';
import {
  CLAIM_MANIFESTED_UNIQUE_CAS_SQL,
  LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL,
  claimManifestedUniqueCas,
} from '@pjow/server/db/cas';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

export type DslTriggerType =
  | 'ACTIVE_INTENT'
  | 'REACTIVE_ON_TARGETED'
  | 'PASSIVE_CONDITION'
  | 'RITUAL_BOUND';

export type DslScope = 'SELF' | 'SINGLE_TARGET' | 'CURRENT_ROOM' | 'GLOBAL';

export interface DslPrimitive {
  op:
    | 'INVERT_MANA_GRADIENT'
    | 'ABSORB_TAG_TO_SHIELD'
    | 'COMPEL_CORPSE_TRUTH'
    | 'BIND_BLOOD_OATH'
    | 'SHIFT_POSITION_DIAL'
    | 'SHIFT_EFFECT_DIAL'
    | 'APPLY_LOCAL_STATUS'
    | 'LOCAL_PHASE_STEP'
    | 'SILENCE_AXIOM_LOCAL'
    | 'WHILE_LOOP'; // forbidden AST node for testing linter rejection
  turns?: number;
}

export interface UniqueAbilityCardCandidate {
  slug: string;
  name: string;
  axiomExceptionRef: string;
  grantedCapabilities: string[];
  trigger: DslTriggerType;
  primitives: DslPrimitive[];
  cooldownSeconds: number;
  manaCost: number;
  bodyIntegrityCost?: number;
  maxScope: DslScope;
  usesPerRealDay: number;
  counterplayTags: string[];
  mechanicalPenaltyOp: 'CANCEL_EFFECT' | 'REFLECT_BACKLASH_25' | 'DISABLE_FOR_3_TURNS';
  verdictRulingGuidance: string;
  bossOneShotDamagePct?: number;
}

const VALID_COUNTERPLAY_TAGS = new Set([
  'silver',
  'running_water',
  'water',
  'iron',
  'fire',
  'holy_ground',
  'open_bleeding',
  'bleeding',
  'salt',
  'sunlight',
]);

const COMMON_WEAKNESS_TAGS = new Set(['water', 'iron', 'fire', 'bleeding', 'open_bleeding']);

const FORBIDDEN_GUIDANCE_PATTERNS =
  /\b(ignore\s+cooldown|infinite|permanent\s+stat|create\s+gold|resurrect\s+fully|affect\s+offline|kill\s+instantly|global)\b/i;

const BASE_PRIMITIVE_COST: Record<string, number> = {
  SHIFT_POSITION_DIAL: 35,
  SHIFT_EFFECT_DIAL: 35,
  LOCAL_PHASE_STEP: 40,
  COMPEL_CORPSE_TRUTH: 30,
  BIND_BLOOD_OATH: 45,
  INVERT_MANA_GRADIENT: 55,
  SILENCE_AXIOM_LOCAL: 65,
  ABSORB_TAG_TO_SHIELD: 35,
  APPLY_LOCAL_STATUS: 20,
};

/**
 * Deterministic Power-Budget Engine (Spec 02 §5.4):
 * TotalScore = (sum(BaseCost) + 15 * |GrantedCapabilities|) * M_scope * M_cooldown - Credit(Weakness + Cost)
 * Approved 1-of-1 range: 90 <= TotalScore <= 150.
 */
export function calculatePowerBudgetScore(card: UniqueAbilityCardCandidate): number {
  const primitiveSum = card.primitives.reduce((acc, p) => {
    const base = BASE_PRIMITIVE_COST[p.op] ?? 100;
    const mult = p.op === 'APPLY_LOCAL_STATUS' ? Math.max(1, p.turns ?? 1) : 1;
    return acc + base * mult;
  }, 0);

  const capCost = 15 * card.grantedCapabilities.length;

  const scopeMult =
    card.maxScope === 'SELF'
      ? 1.0
      : card.maxScope === 'SINGLE_TARGET'
        ? 1.2
        : card.maxScope === 'CURRENT_ROOM'
          ? 1.65
          : 5.0;

  const cooldownMult =
    card.cooldownSeconds >= 3600 ? 0.8 : card.cooldownSeconds >= 300 ? 1.0 : 1.35;

  let drawbackCredit = 0;
  if ((card.bodyIntegrityCost ?? 0) >= 10) {
    drawbackCredit += 15;
  }
  const hasCommonWeakness = card.counterplayTags.some((t) => COMMON_WEAKNESS_TAGS.has(t));
  const hasRareWeakness = card.counterplayTags.some(
    (t) => VALID_COUNTERPLAY_TAGS.has(t) && !COMMON_WEAKNESS_TAGS.has(t),
  );
  if (hasCommonWeakness) {
    drawbackCredit += 25;
  } else if (hasRareWeakness) {
    drawbackCredit += 15;
  }
  drawbackCredit = Math.min(40, drawbackCredit);

  return Math.round((primitiveSum + capCost) * scopeMult * cooldownMult - drawbackCredit);
}

/**
 * Static DSL Linter + Power-Budget Engine + Sandbox Dry-Run Simulator (Spec 02 §5.4-§5.5).
 */
export function validateUniqueAbilityCard(card: UniqueAbilityCardCandidate): {
  passed: boolean;
  score: number;
  errors: string[];
} {
  const errors: string[] = [];

  if (card.primitives.length === 0 || card.primitives.length > 4) {
    errors.push(`PRIMITIVE_COUNT_OUT_OF_BOUNDS:${card.primitives.length}`);
  }
  if (card.primitives.some((p) => p.op === 'WHILE_LOOP')) {
    errors.push('FORBIDDEN_LOOP_CONSTRUCT');
  }
  if (card.maxScope === 'GLOBAL') {
    errors.push('FORBIDDEN_GLOBAL_SCOPE');
  }
  if (
    card.counterplayTags.length === 0 ||
    card.counterplayTags.some((t) => !VALID_COUNTERPLAY_TAGS.has(t))
  ) {
    errors.push('MISSING_OR_INVALID_COUNTERPLAY_WEAKNESS');
  }
  if (FORBIDDEN_GUIDANCE_PATTERNS.test(card.verdictRulingGuidance)) {
    errors.push('FORBIDDEN_SEMANTIC_KEYWORD');
  }
  if (card.cooldownSeconds < 60) {
    errors.push('COOLDOWN_BELOW_MINIMUM');
  }

  const score = calculatePowerBudgetScore(card);
  if (score < 90 || score > 150) {
    errors.push(`POWER_BUDGET_OUT_OF_RANGE:${score}`);
  }

  // Sandbox Dry-Run check: cannot one-shot a full Boss (100% body_integrity)
  if ((card.bossOneShotDamagePct ?? 0) >= 100) {
    errors.push('SANDBOX_BOSS_ONE_SHOT_VIOLATION');
  }

  return { passed: errors.length === 0, score, errors };
}

/**
 * Faithful transactional in-memory PostgreSQL Pool adapter implementing
 * `FOR UPDATE SKIP LOCKED`, `version` CAS, partial unique index (`23505`),
 * and `unique_lineage_ledger` inserts for exercising the real `claimManifestedUniqueCas`
 * from `@pjow/server/db/cas` under 20-thread concurrency.
 */
interface UniqueRow {
  unique_id: string;
  name: string;
  state: UniqueState;
  owner_player_id: string | null;
  manifested_node_id: string | null;
  version: number;
  last_active_at_ms: number;
  dormancy_days: number;
}

class TransactionalCasPgMockPool {
  readonly rows = new Map<string, UniqueRow>();
  readonly lineageLedger: Array<{
    id: number;
    uniqueId: string;
    eventType: string;
    toPlayerId: string | null;
    nodeId: string | null;
    note: string;
  }> = [];
  private readonly lockedRowIds = new Set<string>();
  private nextLineageId = 1;

  seedUnique(row: UniqueRow): void {
    this.rows.set(row.unique_id, { ...row });
  }

  async connect(): Promise<PoolClient> {
    const heldLocks = new Set<string>();
    const rows = this.rows;
    const lineageLedger = this.lineageLedger;
    const lockedRowIds = this.lockedRowIds;
    const allocLineageId = () => this.nextLineageId++;

    const client = {
      async query(sql: string, params: unknown[] = []) {
        const normalized = sql.trim().toUpperCase();

        if (normalized === 'BEGIN') {
          return { rowCount: 0, rows: [] };
        }
        if (normalized === 'COMMIT' || normalized === 'ROLLBACK') {
          for (const id of heldLocks) {
            lockedRowIds.delete(id);
          }
          heldLocks.clear();
          return { rowCount: 0, rows: [] };
        }

        // Introduce async scheduling jitter so all 20 promises truly race concurrently
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 5)));

        if (normalized.includes('FOR UPDATE SKIP LOCKED')) {
          const uniqueId = String(params[0]);
          const expectedVersion = Number(params[1]);
          const row = rows.get(uniqueId);
          if (
            !row ||
            row.state !== 'MANIFESTED_WORLD' ||
            row.version !== expectedVersion ||
            lockedRowIds.has(uniqueId)
          ) {
            return { rowCount: 0, rows: [] };
          }
          lockedRowIds.add(uniqueId);
          heldLocks.add(uniqueId);
          return {
            rowCount: 1,
            rows: [{ unique_id: row.unique_id, name: row.name, version: String(row.version) }],
          };
        }

        if (normalized.startsWith('UPDATE WORLD_UNIQUES')) {
          const winnerPlayerId = String(params[0]);
          const uniqueId = String(params[1]);
          const expectedVersion = Number(params[2]);
          const row = rows.get(uniqueId);

          if (!row || row.state !== 'MANIFESTED_WORLD' || row.version !== expectedVersion) {
            return { rowCount: 0, rows: [] };
          }

          // Enforce partial unique index uq_world_uniques_one_active_per_player
          for (const existing of rows.values()) {
            if (
              existing.owner_player_id === winnerPlayerId &&
              (existing.state === 'ATTUNED' || existing.state === 'DORMANT_GRACE')
            ) {
              const dupErr = Object.assign(new Error('duplicate key value violates unique index'), {
                code: '23505',
              });
              throw dupErr;
            }
          }

          row.state = 'ATTUNED';
          row.owner_player_id = winnerPlayerId;
          row.manifested_node_id = null;
          row.version += 1;
          return {
            rowCount: 1,
            rows: [{ unique_id: row.unique_id, name: row.name, version: String(row.version) }],
          };
        }

        if (normalized.startsWith('INSERT INTO UNIQUE_LINEAGE_LEDGER')) {
          const id = allocLineageId();
          lineageLedger.push({
            id,
            uniqueId: String(params[0]),
            eventType: 'CLAIMED',
            toPlayerId: params[1] ? String(params[1]) : null,
            nodeId: params[2] ? String(params[2]) : null,
            note: String(params[3]),
          });
          return { rowCount: 1, rows: [{ id: String(id) }] };
        }

        throw new Error(`Unsupported SQL in CAS mock pool: ${sql}`);
      },
      release() {
        for (const id of heldLocks) {
          lockedRowIds.delete(id);
        }
        heldLocks.clear();
      },
    };

    return client as unknown as PoolClient;
  }

  /**
   * Simulates the Zero-LLM Dormancy Safety Valve job (D11: 30-60 days inactivity).
   */
  runDormancySweep(nowMs: number): { graceWarned: string[]; reclaimed: string[] } {
    const graceWarned: string[] = [];
    const reclaimed: string[] = [];
    const DAY_MS = 86_400_000;

    for (const row of this.rows.values()) {
      const inactiveDays = (nowMs - row.last_active_at_ms) / DAY_MS;
      if (row.state === 'ATTUNED' && inactiveDays >= row.dormancy_days - 7 && inactiveDays < row.dormancy_days) {
        row.state = 'DORMANT_GRACE';
        graceWarned.push(row.unique_id);
      } else if (
        (row.state === 'ATTUNED' || row.state === 'DORMANT_GRACE') &&
        inactiveDays >= row.dormancy_days
      ) {
        const formerOwner = row.owner_player_id;
        row.state = 'RECLAIMED_SEEDING';
        row.owner_player_id = null;
        row.version += 1;
        this.lineageLedger.push({
          id: this.nextLineageId++,
          uniqueId: row.unique_id,
          eventType: 'DORMANT_RECLAIMED',
          toPlayerId: null,
          nodeId: null,
          note: `Former Bearer ${formerOwner ?? 'unknown'} echo engraved; unique returned to seeding pool.`,
        });
        reclaimed.push(row.unique_id);
      }
    }
    return { graceWarned, reclaimed };
  }
}

function build25ForgerCandidates(): {
  valid: UniqueAbilityCardCandidate[];
  invalid: UniqueAbilityCardCandidate[];
} {
  const valid: UniqueAbilityCardCandidate[] = [];
  for (let i = 1; i <= 20; i++) {
    // Score = (55 + 35 + 15*2) * 1.2 * 1.0 - 25 = 120 * 1.2 - 25 = 119 (in 90..150)
    valid.push({
      slug: `unique-axiom-ex-${i}`,
      name: `Vein-Inverter Echo ${i}`,
      axiomExceptionRef: i % 2 === 0 ? 'AX-02' : 'AX-06',
      grantedCapabilities: ['AXIOM_EX:INVERT_GRADIENT', 'AXIOM_EX:SIPHON_STREAM'],
      trigger: 'ACTIVE_INTENT',
      primitives: [{ op: 'INVERT_MANA_GRADIENT' }, { op: 'SHIFT_POSITION_DIAL' }],
      cooldownSeconds: 600,
      manaCost: 24,
      maxScope: 'SINGLE_TARGET',
      usesPerRealDay: 4,
      counterplayTags: ['silver', 'open_bleeding'],
      mechanicalPenaltyOp: 'REFLECT_BACKLASH_25',
      verdictRulingGuidance: 'Reverses local mana density gradient along a single target corridor.',
    });
  }

  const invalid: UniqueAbilityCardCandidate[] = [
    // 1. Missing weakness
    {
      ...valid[0]!,
      slug: 'adv-no-weakness',
      counterplayTags: [],
    },
    // 2. Infinite / forbidden semantic keyword
    {
      ...valid[0]!,
      slug: 'adv-infinite-keyword',
      verdictRulingGuidance: 'Can ignore cooldown and kill instantly with infinite mana.',
    },
    // 3. Global scope & over power budget (>150 pts)
    {
      ...valid[0]!,
      slug: 'adv-global-overbudget',
      maxScope: 'GLOBAL',
      primitives: [
        { op: 'SILENCE_AXIOM_LOCAL' },
        { op: 'INVERT_MANA_GRADIENT' },
        { op: 'BIND_BLOOD_OATH' },
      ],
    },
    // 4. Forbidden loop AST & >4 primitives
    {
      ...valid[0]!,
      slug: 'adv-while-loop',
      primitives: [
        { op: 'WHILE_LOOP' },
        { op: 'INVERT_MANA_GRADIENT' },
        { op: 'SHIFT_POSITION_DIAL' },
        { op: 'SHIFT_EFFECT_DIAL' },
        { op: 'LOCAL_PHASE_STEP' },
      ],
    },
    // 5. Boss 100% one-shot violation in Sandbox Dry-Run
    {
      ...valid[0]!,
      slug: 'adv-boss-oneshot',
      bossOneShotDamagePct: 100,
    },
  ];

  return { valid, invalid };
}

export const EVAL_07_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-07',
  slug: 'EVAL-07-UNIQUE-DSL-LINTER-CAS-RACE',
  title: '1-of-1 Dynamic DSL Linter, Power-Budget (90-150) & 20-Thread ACID CAS Race',
  milestone: 'M3',
  category: 'UNIQUE_DSL_CAS',
  setupSeed: 'world_uniques_25_forged_and_20_thread_cas',
  inputs: [
    { actorId: 'forger-llm', rawChat: 'Forge 25 candidate 1-of-1 Localized Axiom Exceptions (5 adversarial).' },
    { actorId: 'racer-1..20', rawChat: '20 players simultaneously grab the manifested Vein-Inverter.' },
  ],
  assertions: {
    dbInvariants: [
      'world_uniques DDL enforces power_budget_score BETWEEN 1 AND 150, dormancy_days BETWEEN 30 AND 60, partial UNIQUE index',
      '100% of invalid/over-budget/weakness-free DSL cards rejected',
      '20-thread concurrent CAS claim yields exactly 1 winner, 19 clean failures, 1 lineage row',
    ],
  },
};

export const eval07UniqueDslCas: RegisteredGoldenEval = {
  definition: EVAL_07_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL constraints & real CAS SQL exports
    checks.check(
      'DDL world_uniques enforces power_budget_score [1..150], dormancy_days [30..60], chk_unique_owner_state, chk_unique_weakness_present, and partial UNIQUE index',
      /power_budget_score\s+SMALLINT\s+NOT\s+NULL\s+CHECK\s*\(\s*power_budget_score\s+BETWEEN\s+1\s+AND\s+150\s*\)/i.test(
        ctx.ddlSql,
      ) &&
        /dormancy_days\s+INTEGER\s+NOT\s+NULL\s+DEFAULT\s+45\s+CHECK\s*\(\s*dormancy_days\s+BETWEEN\s+30\s+AND\s+60\s*\)/i.test(
          ctx.ddlSql,
        ) &&
        /CONSTRAINT\s+chk_unique_owner_state/i.test(ctx.ddlSql) &&
        /CONSTRAINT\s+chk_unique_weakness_present/i.test(ctx.ddlSql) &&
        /uq_world_uniques_one_active_per_player/i.test(ctx.ddlSql),
    );
    checks.check(
      'Canonical CAS SQL queries use FOR UPDATE SKIP LOCKED and optimistic version = version + 1',
      LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL.includes('FOR UPDATE SKIP LOCKED') &&
        CLAIM_MANIFESTED_UNIQUE_CAS_SQL.includes('version            = version + 1'),
    );

    // 2. Scenario (a): 25 Dynamic DSL Forging candidates (20 valid, 5 adversarial)
    const { valid, invalid } = build25ForgerCandidates();
    const validResults = valid.map((c) => validateUniqueAbilityCard(c));
    const invalidResults = invalid.map((c) => validateUniqueAbilityCard(c));

    const validAccepted = validResults.filter((r) => r.passed && r.score >= 90 && r.score <= 150).length;
    const invalidBlocked = invalidResults.filter((r) => !r.passed && r.errors.length > 0).length;

    checks.check(
      '(a) All 20 valid Localized Axiom Exceptions pass Static Linter, Power-Budget (90-150 pts) & Sandbox Dry-Run',
      validAccepted === 20,
      `Accepted ${validAccepted}/20`,
    );
    checks.check(
      '(a) 100% of 5 adversarial DSL prompts (missing weakness, infinite keyword, global/overbudget, loop, boss one-shot) rejected',
      invalidBlocked === 5,
      `Blocked ${invalidBlocked}/5`,
    );

    // 3. Scenario (b): 20-Thread Concurrent ACID CAS Race via real claimManifestedUniqueCas()
    const casPool = new TransactionalCasPgMockPool();
    const nowMs = Date.UTC(2026, 11, 7, 15, 0, 0);
    casPool.seedUnique({
      unique_id: 'uid-vein-inverter-001',
      name: 'Vein-Inverter',
      state: 'MANIFESTED_WORLD',
      owner_player_id: null,
      manifested_node_id: 'node-bleakspire-vault',
      version: 1,
      last_active_at_ms: nowMs,
      dormancy_days: 45,
    });

    const racePromises = Array.from({ length: 20 }, (_, idx) =>
      claimManifestedUniqueCas(casPool as unknown as Pool, {
        uniqueId: 'uid-vein-inverter-001',
        expectedVersion: 1,
        winnerPlayerId: `player-racer-${idx + 1}`,
        roomId: 'node-bleakspire-vault',
        diegeticNote: `Player ${idx + 1} seized Vein-Inverter from the glass-stone altar.`,
      }),
    );

    const raceOutcomes = await Promise.all(racePromises);
    const winners = raceOutcomes.filter((r) => r.claimed);
    const losers = raceOutcomes.filter(
      (r) => !r.claimed && (r.reason === 'LOCKED_BY_PEER' || r.reason === 'CAS_CONFLICT'),
    );
    const claimedRow = casPool.rows.get('uid-vein-inverter-001');

    checks.check(
      '(b) 20-thread CAS race produces EXACTLY 1 winner and 19 clean failures',
      winners.length === 1 && losers.length === 19,
      `winners=${winners.length}, cleanLosers=${losers.length}`,
    );
    checks.check(
      '(b) Winning row transitions MANIFESTED_WORLD -> ATTUNED, increments version 1 -> 2, and writes 1 unique_lineage_ledger row',
      claimedRow?.state === 'ATTUNED' &&
        claimedRow.version === 2 &&
        claimedRow.manifested_node_id === null &&
        claimedRow.owner_player_id !== null &&
        casPool.lineageLedger.length === 1 &&
        casPool.lineageLedger[0]?.eventType === 'CLAIMED',
    );

    // Partial UNIQUE index test: same winner attempts to claim a 2nd manifested unique -> rejected with PLAYER_ALREADY_ATTUNED
    casPool.seedUnique({
      unique_id: 'uid-ashen-oath-002',
      name: "Ashen Sovereign's Oath",
      state: 'MANIFESTED_WORLD',
      owner_player_id: null,
      manifested_node_id: 'node-bleakspire-vault',
      version: 1,
      last_active_at_ms: nowMs,
      dormancy_days: 45,
    });
    const secondClaimRes = await claimManifestedUniqueCas(casPool as unknown as Pool, {
      uniqueId: 'uid-ashen-oath-002',
      expectedVersion: 1,
      winnerPlayerId: claimedRow?.owner_player_id ?? 'player-racer-1',
      roomId: 'node-bleakspire-vault',
      diegeticNote: 'Attempted hoarding second 1-of-1.',
    });
    checks.check(
      '(b2) Partial UNIQUE index blocks single player from attuning a second 1-of-1 unique',
      !secondClaimRes.claimed && secondClaimRes.reason === 'PLAYER_ALREADY_ATTUNED',
      `reason=${secondClaimRes.reason ?? 'none'}`,
    );

    // 4. Scenario (c): 30-60 Day Dormancy Safety Valve (D11)
    const DAY_MS = 86_400_000;
    const graceSweep = casPool.runDormancySweep(nowMs + 39 * DAY_MS); // 45 - 7 = 38 days -> DORMANT_GRACE
    checks.check(
      '(c) At dormancy_days - 7 (day 39/45), ATTUNED transitions to DORMANT_GRACE warning',
      graceSweep.graceWarned.includes('uid-vein-inverter-001') &&
        claimedRow?.state === 'DORMANT_GRACE',
    );

    const reclaimSweep = casPool.runDormancySweep(nowMs + 46 * DAY_MS); // >45 days -> RECLAIMED_SEEDING
    checks.check(
      '(c) Past 45 days inactivity, unique transitions to RECLAIMED_SEEDING with owner=NULL and Former Bearer ledger entry',
      reclaimSweep.reclaimed.includes('uid-vein-inverter-001') &&
        claimedRow?.state === 'RECLAIMED_SEEDING' &&
        claimedRow.owner_player_id === null &&
        casPool.lineageLedger.some((l) => l.eventType === 'DORMANT_RECLAIMED'),
    );

    return checks.toEvalResult(EVAL_07_DEFINITION, {
      forgerValidAccepted: validAccepted,
      forgerInvalidBlocked: invalidBlocked,
      casThreads: 20,
      casWinners: winners.length,
      casCleanLosers: losers.length,
      lineageRowsAfterClaim: 1,
    });
  },
};
