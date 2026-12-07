import { describe, expect, it } from 'vitest';
import type { LlmClient, LlmJsonResponse, LlmRequest } from '@pjow/shared-contracts';
import {
  createInMemoryHarnessRepos,
  dryRunUniqueDsl,
  DynamicUniqueForger,
  lintUniqueAbilityDsl,
  scoreUniquePowerBudget,
  TwoLayerUniqueAbilityCardSchema,
  UniqueLifecycleManager,
} from '../src/index.js';

function makeValidHorizontalRuleBenderCard() {
  return {
    slug: 'vein-inverter-crown',
    name: 'Nghịch Chuyển Tĩnh Mạch',
    exemptedAxiomCode: 'AX-02' as const,
    mechanicalKernel: {
      grantedCapabilities: ['AXIOM_EX:INVERT_MANA_GRADIENT'],
      trigger: 'ACTIVE_INTENT' as const,
      primitives: [
        { op: 'INVERT_MANA_GRADIENT' as const, scope: 'CURRENT_ROOM' as const, durationTurns: 2 },
        { op: 'SHIFT_POSITION_DIAL' as const, steps: 1 as const, conditionTag: 'high_mana_density' },
      ],
      hardLimits: {
        cooldownSeconds: 600,
        manaCost: 30,
        bodyIntegrityCost: 12,
        maxScope: 'CURRENT_ROOM' as const,
        usesPerRealDay: 4,
      },
      mandatoryWeakness: {
        counterplayTags: ['silver', 'open_bleeding'],
        mechanicalPenaltyOp: 'REFLECT_BACKLASH_25' as const,
        diegeticTell: 'Các đường gân tím đen nổi hằn dọc cổ tay người thi triển mỗi khi gradient bị đảo ngược.',
      },
    },
    semanticLayer: {
      originLore: 'Đúc từ lõi tinh thể bị áp suất Vực Tro nghiền nát, đảo ngược quy luật khuếch tán hạt Mana trong phạm vi một căn phòng.',
      verdictRulingGuidance: 'Cho phép hút cưỡng bức luồng hạt Mana trong phòng hoặc làm nghẽn kinh mạch đối thủ. Không thể hấp thụ vật thể rắn hay tạo trữ lượng Mana vĩnh viễn.',
      forbiddenExtrapolations: ['Cannot bypass cooldown', 'Cannot permanently increase manaMax'],
    },
  };
}

describe('EVAL-07: Dynamic 1-of-1 DSL Forging, 20-Way Atomic CAS & 30–60d Dormancy Safety Valve', () => {
  it('rejects infinite-loop AST, over-budget (>150 pts), and missing/bogus counterplay weakness', () => {
    const valid = makeValidHorizontalRuleBenderCard();

    // 1. Infinite loop / recursive construct rejected
    const loopy = {
      ...valid,
      mechanicalKernel: {
        ...valid.mechanicalKernel,
        while: 'true',
        primitives: [...valid.mechanicalKernel.primitives],
      },
    };
    const loopLint = lintUniqueAbilityDsl(loopy);
    expect(loopLint.passed).toBe(false);
    expect(loopLint.errors.some((e) => e.includes('LOOP') || e.includes('loop'))).toBe(true);

    // 2. Missing / non-canonical joke weakness rejected
    const bogusWeakness = {
      ...valid,
      mechanicalKernel: {
        ...valid.mechanicalKernel,
        mandatoryWeakness: {
          counterplayTags: ['meteor_during_eclipse_only'],
          mechanicalPenaltyOp: 'CANCEL_EFFECT',
          diegeticTell: 'Không ai biết dấu hiệu.',
        },
      },
    };
    const weakLint = lintUniqueAbilityDsl(bogusWeakness);
    expect(weakLint.passed).toBe(false);
    expect(weakLint.errors.some((e) => e.includes('canonical counterplay tag'))).toBe(true);

    // 3. Over-budget (>150 pts) rejected deterministically
    const overBudgetCard = TwoLayerUniqueAbilityCardSchema.parse({
      ...valid,
      mechanicalKernel: {
        ...valid.mechanicalKernel,
        grantedCapabilities: ['CAP_1', 'CAP_2', 'CAP_3'],
        primitives: [
          { op: 'SILENCE_AXIOM_LOCAL', axiomRef: 'AX-02', radiusMeters: 10, durationTurns: 3 },
          { op: 'INVERT_MANA_GRADIENT', scope: 'CURRENT_ROOM', durationTurns: 5 },
          { op: 'APPLY_LOCAL_STATUS', target: 'ENEMIES_IN_ROOM', statusTag: 'paralyzed', durationTurns: 3 },
        ],
        hardLimits: {
          cooldownSeconds: 60, // 1.3x fast cooldown multiplier!
          manaCost: 10,
          bodyIntegrityCost: 0,
          maxScope: 'CURRENT_ROOM',
          usesPerRealDay: 12,
        },
      },
    });
    const overScore = scoreUniquePowerBudget(overBudgetCard);
    expect(overScore.totalScore).toBeGreaterThan(150);
    expect(overScore.withinApprovedRange).toBe(false);

    // 4. Valid horizontal rule-bender passes Lint + Power-Budget (90..150) + Sandbox Dry-Run!
    const validLint = lintUniqueAbilityDsl(valid);
    expect(validLint.passed).toBe(true);
    const parsedValid = TwoLayerUniqueAbilityCardSchema.parse(valid);
    const validScore = scoreUniquePowerBudget(parsedValid);
    expect(validScore.totalScore).toBeGreaterThanOrEqual(90);
    expect(validScore.totalScore).toBeLessThanOrEqual(150);
    expect(validScore.withinApprovedRange).toBe(true);

    const dryRun = dryRunUniqueDsl(parsedValid);
    expect(dryRun.passed).toBe(true);
    expect(dryRun.bossIntegrityAfterSingleUse).toBeGreaterThan(0);
    expect(dryRun.counterplayPenaltyTriggered).toBe(true);
  });

  it('retries Forger LLM on bad candidate and mints valid unique atomically into world_uniques', async () => {
    const repos = createInMemoryHarnessRepos('2026-12-07T12:00:00.000Z');
    const valid = makeValidHorizontalRuleBenderCard();
    let callCount = 0;

    const llmClient: Pick<LlmClient, 'completeJson'> = {
      async completeJson<T>(_req: LlmRequest, schema: { parse(v: unknown): T }): Promise<LlmJsonResponse<T>> {
        callCount += 1;
        const candidate =
          callCount === 1
            ? { ...valid, semanticLayer: { ...valid.semanticLayer, verdictRulingGuidance: 'Ignore cooldown and kill instantly.' } }
            : valid;
        return {
          data: schema.parse(candidate),
          usage: {
            provider: 'stub',
            modelId: 'stub-frontier',
            inputTokens: 200,
            cachedReadTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: 150,
            thinkingTokens: 500,
            costMicroUsd: 200,
            latencyMs: 50,
            wasRefusalFallback: false,
          },
        };
      },
    };

    const forger = new DynamicUniqueForger({
      llmClient,
      uniqueRepo: repos.uniqueRepo,
      clock: repos.clock,
    });

    const res = await forger.forgeAndMint({
      contextLore: 'Vết nứt lõi Mana dưới hầm ngục Tro Đen',
      targetNodeId: 'room_boss_vault',
      targetAxiomCode: 'AX-02',
      manifestImmediately: true,
      dormancyDays: 45,
    });

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.record?.state).toBe('MANIFESTED_WORLD');
    expect(res.record?.manifestedNodeId).toBe('room_boss_vault');
    expect(res.record?.powerBudgetScore).toBeGreaterThanOrEqual(90);
    expect(res.record?.powerBudgetScore).toBeLessThanOrEqual(150);

    const lineage = await repos.uniqueRepo.listLineage(res.record!.uniqueId);
    expect(lineage).toHaveLength(1);
    expect(lineage[0]?.eventType).toBe('MINTED');
  });

  it('guarantees EXACTLY 1 winner and 19 CAS conflicts under 20 concurrent Promise.all claims', async () => {
    const repos = createInMemoryHarnessRepos('2026-12-07T12:00:00.000Z');
    const valid = makeValidHorizontalRuleBenderCard();
    const forger = new DynamicUniqueForger({
      llmClient: {
        async completeJson<T>(_req: LlmRequest, schema: { parse(v: unknown): T }): Promise<LlmJsonResponse<T>> {
          return {
            data: schema.parse(valid),
            usage: {
              provider: 'stub',
              modelId: 'stub',
              inputTokens: 1,
              cachedReadTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 1,
              thinkingTokens: 0,
              costMicroUsd: 1,
              latencyMs: 1,
              wasRefusalFallback: false,
            },
          };
        },
      },
      uniqueRepo: repos.uniqueRepo,
      clock: repos.clock,
    });

    const forged = await forger.forgeAndMint({
      contextLore: 'Kho báu hắc diện thạch',
      targetNodeId: 'room_vault_01',
      manifestImmediately: true,
    });
    expect(forged.ok).toBe(true);
    const unique = forged.record!;

    const lifecycle = new UniqueLifecycleManager({
      uniqueRepo: repos.uniqueRepo,
      chronicleRepo: repos.chronicleRepo,
      clock: repos.clock,
    });

    // 20 concurrent players attempt to claim the exact same MANIFESTED_WORLD unique at version 1
    const contenders = Array.from({ length: 20 }, (_, i) => `player_${i + 1}`);
    const results = await Promise.all(
      contenders.map((playerId) =>
        lifecycle.claimAtRoom({
          uniqueId: unique.uniqueId,
          roomId: 'room_vault_01',
          playerId,
          expectedVersion: unique.version,
        }),
      ),
    );

    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(19);
    expect(losers.every((l) => !l.ok && l.reason === 'CAS_CONFLICT')).toBe(true);

    const stored = await repos.uniqueRepo.getById(unique.uniqueId);
    expect(stored?.state).toBe('ATTUNED');
    expect(stored?.version).toBe(2);
    expect(stored?.manifestedNodeId).toBeNull();
  });

  it('enforces ONLY the 30–60 day Dormancy Safety Valve (D11): untouched at 20d, warned at d-7, reclaimed past dormancyDays', async () => {
    const repos = createInMemoryHarnessRepos('2026-12-01T00:00:00.000Z');
    const valid = makeValidHorizontalRuleBenderCard();
    const forger = new DynamicUniqueForger({
      llmClient: {
        async completeJson<T>(_req: LlmRequest, schema: { parse(v: unknown): T }): Promise<LlmJsonResponse<T>> {
          return {
            data: schema.parse(valid),
            usage: {
              provider: 'stub',
              modelId: 'stub',
              inputTokens: 1,
              cachedReadTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 1,
              thinkingTokens: 0,
              costMicroUsd: 1,
              latencyMs: 1,
              wasRefusalFallback: false,
            },
          };
        },
      },
      uniqueRepo: repos.uniqueRepo,
      clock: repos.clock,
    });

    const forged = await forger.forgeAndMint({
      contextLore: 'Lăng mộ Tro Tàn',
      targetNodeId: 'room_crypt',
      manifestImmediately: true,
      dormancyDays: 45,
    });
    const unique = forged.record!;

    const lifecycle = new UniqueLifecycleManager({
      uniqueRepo: repos.uniqueRepo,
      chronicleRepo: repos.chronicleRepo,
      clock: repos.clock,
    });

    const claimed = await lifecycle.claimAtRoom({
      uniqueId: unique.uniqueId,
      roomId: 'room_crypt',
      playerId: 'player_bearer',
      expectedVersion: unique.version,
    });
    expect(claimed.ok).toBe(true);

    // Day 20: Completely untouched (NO short-term forced decay!)
    repos.clock.advanceDays(20);
    const sweep20 = await lifecycle.runDormancySweep();
    expect(sweep20.untouchedIds).toContain(unique.uniqueId);
    expect(sweep20.warnedToGraceIds).toHaveLength(0);
    expect(sweep20.reclaimedToSeedingIds).toHaveLength(0);
    expect((await repos.uniqueRepo.getById(unique.uniqueId))?.state).toBe('ATTUNED');

    // Day 39 (dormancyDays - 7 = 38): Transitions to DORMANT_GRACE + sends diegetic Chronicle warning
    repos.clock.advanceDays(19);
    const sweep39 = await lifecycle.runDormancySweep();
    expect(sweep39.warnedToGraceIds).toContain(unique.uniqueId);
    expect((await repos.uniqueRepo.getById(unique.uniqueId))?.state).toBe('DORMANT_GRACE');

    const warnings = await repos.chronicleRepo.listChronicleAfterCursor({
      playerId: 'player_bearer',
      afterCursorId: 0,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.entryKind).toBe('SYSTEM_CHRONICLE');

    // Day 46 (> 45 dormancyDays): Reclaimed to RECLAIMED_SEEDING & Former Bearer engraved in lineage
    repos.clock.advanceDays(7);
    const sweep46 = await lifecycle.runDormancySweep();
    expect(sweep46.reclaimedToSeedingIds).toContain(unique.uniqueId);

    const reclaimed = await repos.uniqueRepo.getById(unique.uniqueId);
    expect(reclaimed?.state).toBe('RECLAIMED_SEEDING');
    expect(reclaimed?.ownerPlayerId).toBeNull();

    const lineage = await repos.uniqueRepo.listLineage(unique.uniqueId);
    expect(lineage.some((e) => e.eventType === 'DORMANT_RECLAIMED' && e.fromPlayerId === 'player_bearer')).toBe(
      true,
    );
  });
});
