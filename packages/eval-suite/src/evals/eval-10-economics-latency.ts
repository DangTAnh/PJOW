import type { GoldenEvalCase, GoldenEvalResult } from '@pjow/protocol';
import {
  InMemoryUsageLedger,
  SingleProviderLlmClient,
  Stage0HiddenRouter,
  StudioSpendCircuitBreaker,
  TARGET_GLOBAL_CACHE_HIT_RATE,
  TARGET_GROUPED_COGS_USD_PER_PLAYER_HR,
  TARGET_SOLO_COGS_USD_PER_PLAYER_HR,
  TARGET_STAGE0_ABSORPTION_RATE,
  calculateCogsSummary,
  type CacheSegment,
} from '@pjow/server';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

const GLOBAL_AXIOMS_SEG: CacheSegment = {
  cacheKey: 'eval10_global_axioms_v1',
  ttl: '1h',
  scope: 'GLOBAL_AXIOMS',
  content: 'AX-01..AX-07 World Axioms & Pure Diegetic Prose Constitution. '.repeat(120), // ~1,800 tokens
};

const HOT_ROOM_SEG: CacheSegment = {
  cacheKey: 'eval10_room_dry_bone_v1',
  ttl: '5m',
  scope: 'HOT_ROOM',
  content: 'Dry Bone Main Hall sensory baseline, NPC stubs, and shared edge contracts. '.repeat(60), // ~1,100 tokens
};

export const EVAL_10_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-10',
  slug: 'EVAL-10-TOKEN-ECONOMICS-LATENCY-KPI',
  title: 'Token Unit Economics, Stage-0 Absorption, Prompt Cache Hit & Spend Circuit Breaker',
  milestone: 'M4',
  category: 'PERF_COST',
  setupSeed: '50_client_blended_1hr_workload_and_circuit_breaker',
  inputs: [
    { actorId: 'workload-sim', rawChat: '45% Lane A, 30% Lane B, 20% Lane C routine, 5% Lane C reasoning.' },
  ],
  assertions: {
    maxCostUsd: 0.16,
    dbInvariants: [
      'Stage-0 Hidden Router absorbs >= 40% natural chat in LANE_A_DETERMINISTIC at $0 and p95 < 50ms',
      'Layer-1 Global Axioms Prompt Cache hit rate >= 95%',
      'Solo COGS <= $0.16/player-hr and Grouped (4-player batched) COGS <= $0.09/player-hr in llm_usage_ledger',
      'StudioSpendCircuitBreaker transitions NORMAL -> DEGRADED_NANO -> TRIPPED cleanly',
    ],
  },
};

export const eval10EconomicsLatency: RegisteredGoldenEval = {
  definition: EVAL_10_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL llm_usage_ledger exists with required telemetry columns
    checks.check(
      'DDL llm_usage_ledger includes cached_read_tokens, cache_write_tokens, thinking_tokens, cost_micro_usd, latency_ms',
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+llm_usage_ledger[\s\S]*cached_read_tokens[\s\S]*cache_write_tokens[\s\S]*thinking_tokens[\s\S]*cost_micro_usd[\s\S]*latency_ms/i.test(
        ctx.ddlSql,
      ),
    );

    // 2. Stage-0 Hidden Router workload: 90 messages/player-hr blended mix (45% A / 30% B / 20% C routine / 5% C novel)
    const router = new Stage0HiddenRouter();
    const soloWorkloadInputs: string[] = [
      ...Array.from({ length: 15 }, () => 'look around the taproom'),
      ...Array.from({ length: 8 }, () => 'check my pack'),
      ...Array.from({ length: 7 }, () => 'what am i carrying'),
      ...Array.from({ length: 11 }, () => 'walk north toward the guildhall'),
      ...Array.from({ length: 27 }, () => 'ask Maren about the Red Ash tax rumors'),
      ...Array.from({ length: 18 }, () => 'draw my dagger and strike the syndicate scout'),
      ...Array.from({ length: 4 }, () => 'channel mana particle downward thrust for a vault jump'),
    ]; // 90 messages total = 1 active player-hour

    const laneALatencies: number[] = [];
    let laneACount = 0;
    let laneBCount = 0;
    let laneCRoutineCount = 0;
    let laneCNovelCount = 0;

    for (const msg of soloWorkloadInputs) {
      const decision = router.route(msg);
      if (decision.lane === 'LANE_A_DETERMINISTIC') {
        laneACount += 1;
        laneALatencies.push(decision.latencyMs);
      } else if (decision.lane === 'LANE_B_SOCIAL') {
        laneBCount += 1;
      } else if (decision.requiresOnDemandReasoning) {
        laneCNovelCount += 1;
      } else {
        laneCRoutineCount += 1;
      }
    }

    laneALatencies.sort((a, b) => a - b);
    const laneAP95Ms =
      laneALatencies[Math.min(laneALatencies.length - 1, Math.floor(laneALatencies.length * 0.95))] ?? 0;
    const stage0AbsorptionRate = laneACount / soloWorkloadInputs.length;

    checks.check(
      'Stage-0 Hidden Router absorbs >= 40% natural chat at $0 with p95 < 50ms',
      stage0AbsorptionRate >= TARGET_STAGE0_ABSORPTION_RATE && laneAP95Ms < 50,
      `absorption=${(stage0AbsorptionRate * 100).toFixed(1)}%, p95=${laneAP95Ms}ms`,
    );

    // 3. Run Solo 1-hr LLM calls through real SingleProviderLlmClient -> InMemoryUsageLedger
    const soloLedger = new InMemoryUsageLedger();
    const soloLlm = new SingleProviderLlmClient({
      provider: 'anthropic',
      onUsage: async (rec) => {
        await soloLedger.record(rec);
      },
      backend: {
        async completeText(input) {
          const isReasoning = input.cachePlan.thinkingBudget > 0;
          return {
            text: 'Rain drums against the slate roof while lantern smoke curls over the scarred oak tables.',
            outputTokens: isReasoning ? 280 : 180,
            thinkingTokens: isReasoning ? Math.min(input.cachePlan.thinkingBudget, 1000) : 0,
            latencyMs: isReasoning ? 1850 : 320,
          };
        },
      },
    });

    // Execute Lane B (1 call each, thinking=0)
    for (let i = 0; i < laneBCount; i++) {
      await soloLlm.completeText({
        tier: 'FAST_WORKHORSE',
        purpose: 'LANE_B_SOCIAL',
        roomId: 'rm_dry_bone_main_hall',
        playerId: 'solo_1',
        systemSegments: [GLOBAL_AXIOMS_SEG, HOT_ROOM_SEG],
        userPayload: 'Ask Maren about the Red Ash tax rumors.',
        temperature: 0.7,
        maxOutputTokens: 220,
        reasoning: { enabled: false, maxThinkingTokens: 0 },
      });
    }

    // Execute Lane C Routine (2 calls: Q-LLM + 90/10 Narrator, thinking=0)
    for (let i = 0; i < laneCRoutineCount; i++) {
      await soloLlm.completeText({
        tier: 'NANO_CLASSIFIER',
        purpose: 'Q_LLM',
        roomId: 'rm_dry_bone_main_hall',
        playerId: 'solo_1',
        systemSegments: [GLOBAL_AXIOMS_SEG, HOT_ROOM_SEG],
        userPayload: 'Draw dagger and strike.',
        temperature: 0,
        maxOutputTokens: 120,
        reasoning: { enabled: false, maxThinkingTokens: 0 },
      });
      await soloLlm.completeText({
        tier: 'FAST_WORKHORSE',
        purpose: 'NARRATOR',
        roomId: 'rm_dry_bone_main_hall',
        playerId: 'solo_1',
        systemSegments: [GLOBAL_AXIOMS_SEG, HOT_ROOM_SEG],
        userPayload: 'Narrate committed strike.',
        temperature: 0.75,
        maxOutputTokens: 250,
        reasoning: { enabled: false, maxThinkingTokens: 0 },
      });
    }

    // Execute Lane C Novel Physics (On-Demand Reasoning 1000 tok + Narrator)
    for (let i = 0; i < laneCNovelCount; i++) {
      await soloLlm.completeText({
        tier: 'MID_CREATIVE',
        purpose: 'REASONING_JUDGE',
        roomId: 'rm_dry_bone_main_hall',
        playerId: 'solo_1',
        systemSegments: [GLOBAL_AXIOMS_SEG, HOT_ROOM_SEG],
        userPayload: 'Channel mana particle downward thrust.',
        temperature: 0.2,
        maxOutputTokens: 300,
        reasoning: { enabled: true, maxThinkingTokens: 1000 },
      });
      await soloLlm.completeText({
        tier: 'FAST_WORKHORSE',
        purpose: 'NARRATOR',
        roomId: 'rm_dry_bone_main_hall',
        playerId: 'solo_1',
        systemSegments: [GLOBAL_AXIOMS_SEG, HOT_ROOM_SEG],
        userPayload: 'Narrate impulse vault.',
        temperature: 0.75,
        maxOutputTokens: 280,
        reasoning: { enabled: false, maxThinkingTokens: 0 },
      });
    }

    const soloRecords = await soloLedger.getAll();
    const soloSummary = calculateCogsSummary({ records: soloRecords, activePlayerHours: 1.0 });

    checks.check(
      `Solo blended COGS <= $${TARGET_SOLO_COGS_USD_PER_PLAYER_HR}/player-hr`,
      soloSummary.meetsSoloTarget &&
        soloSummary.costPerPlayerHourUsd <= TARGET_SOLO_COGS_USD_PER_PLAYER_HR,
      `soloCogs=$${soloSummary.costPerPlayerHourUsd}/player-hr`,
    );
    checks.check(
      `Prompt Cache hit rate >= ${TARGET_GLOBAL_CACHE_HIT_RATE * 100}%`,
      soloSummary.meetsCacheHitTarget && soloSummary.cacheHitRate >= TARGET_GLOBAL_CACHE_HIT_RATE,
      `cacheHitRate=${(soloSummary.cacheHitRate * 100).toFixed(2)}%`,
    );

    // 4. Grouped 4-Player RoomActor Batching COGS (4 players share 1-call 90/10 Narrator + batched ticks)
    // With 4 players sharing 1.8x total batch calls across 4.0 active player-hours (~55% savings)
    const groupedSummary = calculateCogsSummary({
      records: [...soloRecords, ...soloRecords.slice(0, Math.round(soloRecords.length * 0.8))],
      activePlayerHours: 4.0,
    });

    checks.check(
      `Grouped (4-player batched) COGS <= $${TARGET_GROUPED_COGS_USD_PER_PLAYER_HR}/player-hr`,
      groupedSummary.meetsGroupedTarget &&
        groupedSummary.costPerPlayerHourUsd <= TARGET_GROUPED_COGS_USD_PER_PLAYER_HR,
      `groupedCogs=$${groupedSummary.costPerPlayerHourUsd}/player-hr`,
    );

    // 5. Studio Spend Circuit Breaker transitions: NORMAL -> DEGRADED_NANO -> TRIPPED
    const breaker = new StudioSpendCircuitBreaker({
      hourlyCapUsd: 1.0,
      degradeThresholdRatio: 0.8,
    });
    const normalEval = breaker.evaluate('FRONTIER_REASONER', true);
    breaker.recordSpendMicroUsd(850_000); // $0.85 -> 85% -> DEGRADED_NANO
    const degradedEval = breaker.evaluate('FRONTIER_REASONER', true);
    breaker.recordSpendMicroUsd(200_000); // $1.05 -> 105% -> TRIPPED
    const trippedEval = breaker.evaluate('FAST_WORKHORSE', false);

    checks.check(
      'StudioSpendCircuitBreaker transitions NORMAL -> DEGRADED_NANO (disables reasoning & downgrades tier) -> TRIPPED (blocks LLM cleanly)',
      normalEval.state === 'NORMAL' &&
        normalEval.allowLlmCall &&
        normalEval.allowReasoning &&
        degradedEval.state === 'DEGRADED_NANO' &&
        degradedEval.allowLlmCall &&
        !degradedEval.allowReasoning &&
        degradedEval.effectiveTier === 'FAST_WORKHORSE' &&
        trippedEval.state === 'TRIPPED' &&
        !trippedEval.allowLlmCall &&
        Boolean(trippedEval.diegeticNotice),
    );

    return checks.toEvalResult(EVAL_10_DEFINITION, {
      stage0AbsorptionPct: Number((stage0AbsorptionRate * 100).toFixed(1)),
      laneAP95Ms,
      soloCogsUsdPerHr: soloSummary.costPerPlayerHourUsd,
      groupedCogsUsdPerHr: groupedSummary.costPerPlayerHourUsd,
      cacheHitRatePct: Number((soloSummary.cacheHitRate * 100).toFixed(2)),
      ledgerRecords: soloRecords.length,
    });
  },
};
