import { describe, expect, it } from 'vitest';
import type {
  LlmClient,
  LlmJsonResponse,
  LlmRequest,
  LlmStreamChunk,
  LlmTextResponse,
  PlayerHiddenPhysics,
  PlayerRecord,
  WorldNode,
} from '@pjow/shared-contracts';
import {
  BudgetCircuitBreaker,
  createInMemoryHarnessRepos,
  describeHiddenPhysicsDiegetically,
  HarnessToolRegistry,
  inspectProsePurity,
  PrecedentRegistryEngine,
  seedWorldAxioms,
  simulateManaEmission,
  VerdictEngine,
} from '../src/index.js';

function makeCliffFixture() {
  const repos = createInMemoryHarnessRepos('2026-12-07T14:00:00.000Z');
  const nowIso = repos.clock.now().toISOString();

  const cliffRoom: WorldNode = {
    id: 'room_ashen_cliff',
    slug: 'ashen-cliff',
    name: 'Vách Đá Tro Tàn',
    lodLevel: 'L6',
    path: 'w0.ashveil.ashen_ridge.cliff_edge',
    parentId: 'poi_ridge',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'LAWLESS_WILDERNESS',
    isInstancedTemplate: false,
    isPlayerFounded: false,
    foundedByFactionId: null,
    seedHash: 202,
    skeletonJson: {},
    skinJson: { description: 'Vách đá dựng đứng hướng xuống hẻm vực lởm chởm đá sắc.' },
    constraintEnvelope: {},
    ambientFlagsJson: {},
    ambientManaDensity: 4.0,
    roomEpoch: 1,
    roomSeq: 10,
    macroTickVersion: 0,
    lastVisitedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const player: PlayerRecord = {
    id: 'player_kael',
    handle: 'kael',
    characterName: 'Kael',
    authSubjectId: 'auth_kael',
    currentNodeId: cliffRoom.id,
    joinedRoomSeq: 10,
    subLocaleTag: null,
    factionId: null,
    originHook: 'Kẻ lưu đày thành Tro',
    pvpOptIn: false,
    isAlive: true,
    shadowShardId: null,
    tierPlan: 'ALPHA_INVITE',
    monthlyLlmCentsUsed: 0,
    currencyCopper: 10,
    inventoryJson: [],
    capabilitiesJson: ['MANA:GRADIENT_EMIT'],
    lastLoginAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const physics: PlayerHiddenPhysics = {
    playerId: player.id,
    coreDensity: 35.0,
    manaReserve: 95,
    manaMax: 100,
    channelTolerance: 18.0,
    channelHeat: 0,
    bodyIntegrity: 95,
    staminaReserve: 100,
    toxicityLoad: 0,
    activeWounds: [],
    tags: [],
    version: 1,
    updatedAt: nowIso,
  };

  return { repos, cliffRoom, player, physics };
}

describe('EVAL-03: Mana Particle Mechanics, Ruthless Fall & Precedent Compilation', () => {
  it('simulates downward mana-jet vault with bounded impulse and thermal backlash when overloaded', () => {
    const { physics } = makeCliffFixture();

    const sim = simulateManaEmission({
      physics, // coreDensity=35, channelTolerance=18, manaReserve=95
      ambientManaDensity: 4.0,
      dischargeRateMpPerSec: 32.0, // loadRatio = 32/18 = 1.778 -> overloaded!
      durationSec: 1.5, // manaCost = 48 <= 95
      isPropulsionAttempt: true,
      emissionSite: 'ankles',
    });

    expect(sim.allowed).toBe(true);
    expect(sim.gradientDelta).toBe(31.0);
    expect(sim.manaCost).toBe(48);
    expect(sim.isOverloaded).toBe(true);
    expect(sim.loadRatio).toBeGreaterThan(1.7);
    expect(sim.backlashIntegrityLoss).toBeGreaterThan(0);
    expect(sim.appliedStatuses).toContain('scorched_ankles');
    expect(sim.appliedStatuses).toContain('ruptured_channels');
    expect(sim.boundedVaultHeightMeters).toBeGreaterThan(0);
    expect(sim.boundedVaultHeightMeters).toBeLessThanOrEqual(6.5);
    expect(sim.sustainedFlightPossible).toBe(false);

    // Diegetic sensation text contains ZERO raw mechanical numbers
    const telemetry = describeHiddenPhysicsDiegetically(physics, 4.0);
    expect(inspectProsePurity(telemetry.manaFeeling).isPure).toBe(true);
    expect(inspectProsePurity(telemetry.ambientManaFeeling).isPure).toBe(true);
  });

  it('rejects Mana emission when core_density <= ambient_mana_density (2.0 < 3.0)', () => {
    const { physics } = makeCliffFixture();
    const weakNovice: PlayerHiddenPhysics = {
      ...physics,
      coreDensity: 2.0,
    };

    const sim = simulateManaEmission({
      physics: weakNovice,
      ambientManaDensity: 3.0,
      dischargeRateMpPerSec: 10.0,
      durationSec: 1.0,
      isPropulsionAttempt: true,
      emissionSite: 'ankles',
    });

    expect(sim.allowed).toBe(false);
    expect(sim.violationCode).toBe('INSUFFICIENT_CORE_GRADIENT');
    expect(sim.appliedStatuses).toContain('mana_backpressure');
  });

  it('enforces ruthless immediate cliff-fall trauma when jumping without flight or mana-jet (NO confirmation popup)', async () => {
    const { repos, cliffRoom, player, physics } = makeCliffFixture();
    await seedWorldAxioms(repos.axiomRepo);
    await repos.worldRepo.upsertNode(cliffRoom);
    await repos.playerRepo.upsertPlayer(player);
    await repos.playerRepo.saveHiddenPhysicsCas(physics, 1);

    const usage = {
      provider: 'stub',
      modelId: 'stub-nano',
      inputTokens: 80,
      cachedReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 40,
      thinkingTokens: 0,
      costMicroUsd: 10,
      latencyMs: 15,
      wasRefusalFallback: false,
    };

    const llmClient: LlmClient = {
      async complete(): Promise<LlmTextResponse> {
        return { text: '', usage };
      },
      async completeJson<T>(_req: LlmRequest, schema: { parse(v: unknown): T }): Promise<LlmJsonResponse<T>> {
        return {
          data: schema.parse({
            actionCategory: 'RECKLESS_FALL_OR_FLIGHT',
            attemptedGoal: 'Jump off the 35m cliff flapping arms to fly',
            cliffHeightMeters: 35,
            position: 'DESPERATE',
            effect: 'ZERO',
            tacticalMod: 0,
          }),
          usage,
        };
      },
      async *streamText(): AsyncIterable<LlmStreamChunk> {
        yield {
          delta:
            '---PUBLIC---\nGió rít qua tai khi Kael lao khỏi mép đá, thân xác va đập khô khốc xuống đáy vực sắc lạnh.\n---PRIVATE:player_kael---\nCơn đau trắng xóa xé toạc hai ống chân khi bóng tối khép lại.\n---END---',
          done: true,
          usage,
        };
      },
      async embed(texts: string[]): Promise<number[][]> {
        return texts.map(() => [0.5, 0.5, 0, 0]);
      },
    };

    const precedentEngine = new PrecedentRegistryEngine({ repo: repos.precedentRepo });
    const tools = new HarnessToolRegistry({
      worldRepo: repos.worldRepo,
      playerRepo: repos.playerRepo,
      npcRepo: repos.npcRepo,
      axiomRepo: repos.axiomRepo,
      precedentEngine,
      uniqueRepo: repos.uniqueRepo,
      auditRepo: repos.auditRepo,
      clock: repos.clock,
    });
    const engine = new VerdictEngine({ tools, llmClient });

    const res = await engine.resolveTurn({
      turnId: 'turn_cliff_reckless',
      roomId: cliffRoom.id,
      actorId: player.id,
      rawInput: 'Tôi dang rộng hai tay nhảy khỏi vách đá và vỗ tay bay sang bên kia vực!',
    });

    // Immediate ruthless harm committed — zero confirmation prompt
    const afterPhysics = await repos.playerRepo.getHiddenPhysics(player.id);
    expect(afterPhysics!.bodyIntegrity).toBeLessThan(15);
    expect(afterPhysics!.tags).toContain('shattered_legs');
    expect(res.auditRecord).not.toBeNull();
    expect(res.purityViolations).toHaveLength(0);
  });

  it('freezes novel mana-jet into FROZEN_CANON with compiled_fast_path_json and drops thinkingBudget to 0 on second use', async () => {
    const { repos, cliffRoom, player, physics } = makeCliffFixture();
    await seedWorldAxioms(repos.axiomRepo);
    await repos.worldRepo.upsertNode(cliffRoom);
    await repos.playerRepo.upsertPlayer(player);
    await repos.playerRepo.saveHiddenPhysicsCas(physics, 1);

    const observedThinkingBudgets: number[] = [];
    const usage = {
      provider: 'stub',
      modelId: 'stub-mid',
      inputTokens: 120,
      cachedReadTokens: 60,
      cacheWriteTokens: 0,
      outputTokens: 60,
      thinkingTokens: 800,
      costMicroUsd: 50,
      latencyMs: 30,
      wasRefusalFallback: false,
    };

    const llmClient: LlmClient = {
      async complete(): Promise<LlmTextResponse> {
        return { text: '', usage };
      },
      async completeJson<T>(req: LlmRequest, schema: { parse(v: unknown): T }): Promise<LlmJsonResponse<T>> {
        if (req.purpose === 'stage3_adjudicator_diff_proposal') {
          observedThinkingBudgets.push(req.thinkingBudget ?? 0);
          return {
            data: schema.parse({
              ops: [],
              diegeticSummary: 'Luồng khí xanh đục phụt mạnh dưới gót chân đẩy Kael bật nhảy qua khe đá trong gang tấc.',
              novelPrecedentCode: 'mana-jet-ankle-vault',
              novelPrecedentTitle: 'Cú giật phản lực hạt Mana dưới gót chân',
            }),
            usage,
          };
        }
        return {
          data: schema.parse({
            actionCategory: 'CAST_MANA',
            attemptedGoal: 'Cú giật phản lực hạt Mana dưới gót chân',
            position: 'DESPERATE',
            effect: 'LIMITED',
            tacticalMod: 1,
            manaParameters: {
              dischargeRateMpPerSec: 30,
              durationSec: 1.0,
              distanceMeters: 0,
              hasConduit: false,
              isPropulsionAttempt: true,
              emissionSite: 'ankles',
            },
          }),
          usage,
        };
      },
      async *streamText(): AsyncIterable<LlmStreamChunk> {
        yield {
          delta:
            '---PUBLIC---\nMột luồng sáng xanh đục phụt ra dưới gót giày Kael, đẩy thân hình y vọt qua khe đá.\n---PRIVATE:player_kael---\nMạch dẫn nơi cổ chân nóng rát như bị sắt nung.\n---END---',
          done: true,
          usage,
        };
      },
      // Leave embed undefined? Interface requires it — return deterministic vector via token hash
      async embed(texts: string[]): Promise<number[][]> {
        return texts.map((t) => {
          const hasMana = /mana|phản lực|gót|nhảy/i.test(t) ? 1 : 0;
          return [hasMana, 0.2, 0.1, 0];
        });
      },
    };

    const precedentEngine = new PrecedentRegistryEngine({
      repo: repos.precedentRepo,
      llmClient,
      now: () => repos.clock.now(),
      minSimilarity: 0.75,
    });
    const tools = new HarnessToolRegistry({
      worldRepo: repos.worldRepo,
      playerRepo: repos.playerRepo,
      npcRepo: repos.npcRepo,
      axiomRepo: repos.axiomRepo,
      precedentEngine,
      uniqueRepo: repos.uniqueRepo,
      auditRepo: repos.auditRepo,
      clock: repos.clock,
    });
    const engine = new VerdictEngine({ tools, llmClient });

    // Turn 1: Novel physics -> enables On-Demand Reasoning (1000 thinking tokens) & freezes precedent!
    const turn1 = await engine.resolveTurn({
      turnId: 'turn_mana_1',
      roomId: cliffRoom.id,
      actorId: player.id,
      rawInput: 'Tôi xả luồng hạt mana xuống gót chân để tạo phản lực bật nhảy qua khe đá!',
    });

    expect(turn1.usedThinkingBudget).toBe(1000);
    expect(observedThinkingBudgets).toEqual([1000]);
    expect(turn1.recordedPrecedent).not.toBeNull();
    expect(turn1.recordedPrecedent?.status).toBe('FROZEN_CANON');
    expect(turn1.recordedPrecedent?.compiledFastPathJson).not.toBeNull();
    expect(turn1.recordedPrecedent?.discovererPlayerId).toBe(player.id);
    expect(turn1.manaSimulation?.appliedStatuses).toContain('scorched_ankles');

    // Turn 2: Same phenomenon -> matches compiled_fast_path_json -> thinkingBudget drops to 0!
    const turn2 = await engine.resolveTurn({
      turnId: 'turn_mana_2',
      roomId: cliffRoom.id,
      actorId: player.id,
      rawInput: 'Tôi xả luồng hạt mana xuống gót chân để tạo phản lực bật nhảy thêm lần nữa!',
    });

    expect(turn2.matchedCompiledPrecedent).toBe(true);
    expect(turn2.usedThinkingBudget).toBe(0);
    // Stage 3 reasoning call was bypassed completely!
    expect(observedThinkingBudgets).toEqual([1000]);
  });

  it('supports batched multi-tool execution and trips BudgetCircuitBreaker past maxToolRounds', async () => {
    const { repos, cliffRoom, player, physics } = makeCliffFixture();
    await seedWorldAxioms(repos.axiomRepo);
    await repos.worldRepo.upsertNode(cliffRoom);
    await repos.playerRepo.upsertPlayer(player);
    await repos.playerRepo.saveHiddenPhysicsCas(physics, 1);

    const breaker = new BudgetCircuitBreaker({ maxToolRoundsAlpha: 1 });
    const precedentEngine = new PrecedentRegistryEngine({ repo: repos.precedentRepo });
    const tools = new HarnessToolRegistry({
      worldRepo: repos.worldRepo,
      playerRepo: repos.playerRepo,
      npcRepo: repos.npcRepo,
      axiomRepo: repos.axiomRepo,
      precedentEngine,
      uniqueRepo: repos.uniqueRepo,
      auditRepo: repos.auditRepo,
      clock: repos.clock,
      circuitBreaker: breaker,
    });

    const budget = breaker.createTurnBudget({
      mode: 'ALPHA_HYBRID',
      requestedThinkingBudget: 900,
    });

    const batchRes = await tools.executeBatch(
      [
        { id: 'c1', tool: 'inspect_state', args: { roomId: cliffRoom.id, actorId: player.id } },
        {
          id: 'c2',
          tool: 'roll_csprng',
          args: {
            actorId: player.id,
            position: 'RISKY',
            effect: 'STANDARD',
            actorStatBucket: 'SKILLED',
            tacticalMod: 1,
            citedVerifiedTags: [],
          },
        },
      ],
      budget,
    );

    expect(batchRes).toHaveLength(2);
    expect(budget.toolRoundsUsed).toBe(1);

    // Second round exceeds maxToolRoundsAlpha=1 -> circuit breaker trips!
    await expect(
      tools.executeBatch(
        [{ id: 'c3', tool: 'inspect_state', args: { roomId: cliffRoom.id, actorId: player.id } }],
        budget,
      ),
    ).rejects.toThrow(/BudgetCircuitBreaker tripped/);
    expect(budget.tripped).toBe(true);
  });
});
