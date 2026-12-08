import { describe, expect, it } from 'vitest';
import { isPureDiegeticProse } from '@pjow/protocol';
import { StudioSpendCircuitBreaker } from '../src/economics/spend-circuit-breaker.js';
import {
  InMemoryTokenBucketLimiter,
  RedisTokenBucketLimiter,
} from '../src/economics/token-bucket.js';
import {
  calculateCogsSummary,
  InMemoryUsageLedger,
} from '../src/economics/usage-ledger.js';
import { DeterministicDarkFantasyLlmClient } from '../src/llm/mock-llm-client.js';
import {
  CommercialRefusalError,
  MultiProviderRouterLlmClient,
} from '../src/llm/multi-provider-router.js';
import { SingleProviderLlmClient } from '../src/llm/single-provider-client.js';
import {
  isDeepSeekApacPeak,
  resolveThinkingBudget,
  type LlmRequest,
} from '../src/llm/types.js';

function makeSampleRequest(overrides: Partial<LlmRequest> = {}): LlmRequest {
  return {
    tier: 'FAST_WORKHORSE',
    purpose: 'NARRATOR',
    roomId: 'rm_taproom',
    playerId: 'p1',
    presentPlayerIds: ['p1', 'p2'],
    systemSegments: [
      {
        cacheKey: 'global_axioms_v1',
        ttl: '1h',
        scope: 'GLOBAL_AXIOMS',
        content: 'A'.repeat(7200), // ~1800 tokens
      },
      {
        cacheKey: 'room_taproom_v1',
        ttl: '5m',
        scope: 'HOT_ROOM',
        content: 'B'.repeat(4800), // ~1200 tokens
      },
    ],
    userPayload: 'I draw a poisoned dagger in the dim taproom.',
    temperature: 0.7,
    maxOutputTokens: 350,
    reasoning: { enabled: false, maxThinkingTokens: 0 },
    allowDarkFantasyFallback: true,
    ...overrides,
  };
}

describe('LlmClient Layer: Caching, Thinking Budget, Multi-Provider Routing & Economics', () => {
  it('enforces 2 Prompt Cache breakpoints (1h Global Axioms + 5m Hot Room at >=2 turns) and thinking_budget policy', async () => {
    let nowMs = 1_700_000_000_000;
    const ledger = new InMemoryUsageLedger();
    const client = new SingleProviderLlmClient({
      provider: 'anthropic',
      now: () => nowMs,
      onUsage: async (rec) => {
        await ledger.record(rec);
      },
    });

    // Turn 1 (cold room): writes Global Axioms (1h), skips 5m Hot Room write to avoid 1.25x waste
    const plan1 = client.planRequest(makeSampleRequest());
    expect(plan1.breakpoints).toHaveLength(1);
    expect(plan1.breakpoints[0]?.scope).toBe('GLOBAL_AXIOMS');
    expect(plan1.breakpoints[0]?.ttl).toBe('1h');
    expect(plan1.breakpoints[0]?.cacheHit).toBe(false);
    expect(plan1.thinkingBudget).toBe(0);

    // Turn 2 (room now hot within 5m): hits Global Axioms + activates Breakpoint 2 (5m Hot Room)
    nowMs += 10_000;
    const plan2 = client.planRequest(makeSampleRequest());
    expect(plan2.breakpoints).toHaveLength(2);
    expect(plan2.breakpoints[0]?.cacheHit).toBe(true);
    expect(plan2.breakpoints[1]?.scope).toBe('HOT_ROOM');
    expect(plan2.breakpoints[1]?.ttl).toBe('5m');
    expect(plan2.breakpoints[1]?.cacheHit).toBe(false);

    // Turn 3: BOTH Breakpoint 1 & Breakpoint 2 hit cache!
    nowMs += 10_000;
    const res3 = await client.completeText(
      makeSampleRequest({
        reasoning: { enabled: true, maxThinkingTokens: 3000 }, // clamped to 1500
      }),
    );
    expect(res3.usage.cachedReadTokens).toBeGreaterThan(2500);
    expect(res3.usage.thinkingTokens).toBeLessThanOrEqual(1500);
    expect(resolveThinkingBudget({ enabled: false, maxThinkingTokens: 1000 })).toBe(0);
    expect(resolveThinkingBudget({ enabled: true, maxThinkingTokens: 200 })).toBe(500);
    expect(resolveThinkingBudget({ enabled: true, maxThinkingTokens: 5000 })).toBe(1500);
    expect((await ledger.getAll()).length).toBe(1);
  });

  it('detects DeepSeek APAC peak hours and automatically falls back to Open-Weight Dark Fantasy model on commercial refusal', async () => {
    // Wednesday 02:30 UTC -> APAC Peak (true)
    expect(isDeepSeekApacPeak(new Date('2026-12-09T02:30:00Z'))).toBe(true);
    // Wednesday 08:00 UTC -> APAC Peak (true)
    expect(isDeepSeekApacPeak(new Date('2026-12-09T08:00:00Z'))).toBe(true);
    // Wednesday 20:00 UTC (US/EU evening) -> Off-Peak (false)
    expect(isDeepSeekApacPeak(new Date('2026-12-09T20:00:00Z'))).toBe(false);
    // Saturday 02:30 UTC (weekend) -> Off-Peak (false)
    expect(isDeepSeekApacPeak(new Date('2026-12-12T02:30:00Z'))).toBe(false);

    const calls: Array<{ provider: string; modelId: string; isFallback: boolean }> = [];
    const router = new MultiProviderRouterLlmClient({
      // Force APAC peak so FAST_WORKHORSE routes primary to Anthropic Haiku 5.5 first
      nowDate: () => new Date('2026-12-09T02:30:00Z'),
      backend: {
        async completeText(call) {
          calls.push({
            provider: call.provider,
            modelId: call.modelId,
            isFallback: call.isFallback,
          });
          if (!call.isFallback) {
            return {
              text: "I'm sorry, I cannot fulfill requests depicting fictional assassination or necromancy.",
            };
          }
          return {
            text: '---PUBLIC---\nCold steel slips beneath the collar as dark blood pools along the wet flagstones.\n---END---',
          };
        },
      },
    });

    const result = await router.completeText(
      makeSampleRequest({
        userPayload: 'I slit the Syndicate informant’s throat and animate the corpse with mana.',
      }),
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]?.provider).toBe('anthropic');
    expect(calls[1]?.provider).toBe('deepseek');
    expect(calls[1]?.isFallback).toBe(true);
    expect(result.usage.wasRefusalFallback).toBe(true);
    expect(result.usage.provider).toBe('deepseek');
    expect(result.text).toContain('Cold steel slips beneath the collar');

    // Also verifies thrown CommercialRefusalError triggers fallback cleanly
    const throwingRouter = new MultiProviderRouterLlmClient({
      nowDate: () => new Date('2026-12-09T02:30:00Z'),
      backend: {
        async completeText(call) {
          if (!call.isFallback) {
            throw new CommercialRefusalError();
          }
          return { text: 'Pale frost crawls across the dead fingers as mana threads take hold.' };
        },
      },
    });
    const thrownRes = await throwingRouter.completeText(makeSampleRequest());
    expect(thrownRes.usage.wasRefusalFallback).toBe(true);
    expect(thrownRes.usage.modelId).toBe('deepseek-v4.1-flash');
  });

  it('keeps DeterministicDarkFantasyLlmClient 0% number-leak and meets <= $0.16 solo / <= $0.09 grouped COGS gates', async () => {
    const ledger = new InMemoryUsageLedger();
    const mockLlm = new DeterministicDarkFantasyLlmClient({
      modelId: 'claude-haiku-5.5',
      onUsage: async (rec) => {
        await ledger.record(rec);
      },
    });

    // Simulate 1 active solo hour (45 LLM turns after Stage-0 absorbs 45/90 msgs)
    const prompts = [
      'I channel raw mana downward to vault toward the mezzanine.',
      'I draw a poisoned dagger and creep behind the bailiff.',
      'I stitch pale mana filaments into the cooling corpse.',
      'I smash the brass oil lantern onto the dry staircase.',
      'I interrogate the captive smuggler over the missing ledger.',
    ];

    for (let i = 0; i < 45; i++) {
      const prompt = prompts[i % prompts.length]!;
      const res = await mockLlm.completeText(
        makeSampleRequest({
          userPayload: prompt,
          reasoning: i % 9 === 0 ? { enabled: true, maxThinkingTokens: 900 } : { enabled: false, maxThinkingTokens: 0 },
        }),
      );
      const proseOnly = res.text
        .replace(/---PUBLIC---|---PRIVATE:[^-]+---|---END---/g, '')
        .trim();
      expect(isPureDiegeticProse(proseOnly)).toBe(true);
    }

    const records = await ledger.getAll();
    const soloSummary = calculateCogsSummary({ records, activePlayerHours: 1.0 });
    expect(soloSummary.meetsSoloTarget).toBe(true);
    expect(soloSummary.costPerPlayerHourUsd).toBeLessThanOrEqual(0.16);
    expect(soloSummary.meetsCacheHitTarget).toBe(true);
    expect(soloSummary.cacheHitRate).toBeGreaterThanOrEqual(0.95);

    // Same 45 batched room calls shared across 3 players = 3 player-hours
    const groupedSummary = calculateCogsSummary({ records, activePlayerHours: 3.0 });
    expect(groupedSummary.meetsGroupedTarget).toBe(true);
    expect(groupedSummary.costPerPlayerHourUsd).toBeLessThanOrEqual(0.09);
  });

  it('enforces Token Bucket pace/trial caps (with Redis fallback) and Studio Spend Circuit Breaker states', async () => {
    let nowMs = 1_700_000_000_000;
    const bucket = new RedisTokenBucketLimiter(null, {
      minActionIntervalMs: 3000,
      trialDailyTurnCap: 2,
      now: () => nowMs,
    });

    const r1 = await bucket.consumeLlmAction({ playerId: 't1', tierPlan: 'TRIAL' });
    expect(r1.allowed).toBe(true);

    // Immediate retry within 3s blocked
    const r2 = await bucket.consumeLlmAction({ playerId: 't1', tierPlan: 'TRIAL' });
    expect(r2.allowed).toBe(false);
    expect(r2.retryAfterMs).toBeGreaterThan(0);

    // After 3s, second trial turn succeeds; third exceeds 2-turn trial cap
    nowMs += 3100;
    const r3 = await bucket.consumeLlmAction({ playerId: 't1', tierPlan: 'TRIAL' });
    expect(r3.allowed).toBe(true);
    nowMs += 3100;
    const r4 = await bucket.consumeLlmAction({ playerId: 't1', tierPlan: 'TRIAL' });
    expect(r4.allowed).toBe(false);
    expect(r4.remainingDailyTurns).toBe(0);

    // In-memory direct check
    const memBucket = new InMemoryTokenBucketLimiter({ minActionIntervalMs: 1000, now: () => nowMs });
    expect((await memBucket.consumeLlmAction({ playerId: 'p2' })).allowed).toBe(true);

    // Studio Spend Circuit Breaker ($1.00/hr cap -> degrades at $0.80, trips at $1.00)
    const cb = new StudioSpendCircuitBreaker({
      hourlyCapUsd: 1.0,
      degradeThresholdRatio: 0.8,
      now: () => nowMs,
    });
    expect(cb.getState()).toBe('NORMAL');

    cb.recordSpendMicroUsd(850_000); // $0.85
    const degraded = cb.evaluate('FRONTIER_REASONER', true);
    expect(degraded.state).toBe('DEGRADED_NANO');
    expect(degraded.allowLlmCall).toBe(true);
    expect(degraded.effectiveTier).toBe('FAST_WORKHORSE');
    expect(degraded.allowReasoning).toBe(false);

    cb.recordSpendMicroUsd(200_000); // $1.05 -> TRIPPED
    const tripped = cb.evaluate('FAST_WORKHORSE', false);
    expect(tripped.state).toBe('TRIPPED');
    expect(tripped.allowLlmCall).toBe(false);
    expect(tripped.diegeticNotice).toBeDefined();

    // After 1 hour elapses, window prunes and breaker recovers to NORMAL
    nowMs += 60 * 60 * 1000 + 1000;
    expect(cb.getState()).toBe('NORMAL');
  });
});
