import { describe, expect, it, vi } from 'vitest';
import {
  PlayerRecordSchema,
  type LlmClient,
  type LlmUsageReceipt,
  type PlayerRecord,
} from '@pjow/shared-contracts';
import {
  ContextPyramidAssembler,
  DelayedRumorPropagationQueue,
  FactionPoliticsEngine,
  LAUNCH_IDS,
  MacroChronicleTicker,
  NpcSimulationEngine,
  PLAYER_NODE_BLUEPRINT_COSTS,
  createInMemoryWorldRepos,
  seedLaunchCountry,
} from '../src/index.js';

const MOCK_USAGE: LlmUsageReceipt = {
  provider: 'mock',
  modelId: 'mock-fast',
  inputTokens: 500,
  cachedReadTokens: 300,
  cacheWriteTokens: 0,
  outputTokens: 180,
  thinkingTokens: 0,
  costMicroUsd: 150,
  latencyMs: 20,
  wasRefusalFallback: false,
};

function makePlayer(id: string, name: string, nodeId: string, factionId: string | null = null): PlayerRecord {
  const now = '2026-12-01T12:00:00.000Z';
  return PlayerRecordSchema.parse({
    id,
    handle: name.toLowerCase(),
    characterName: name,
    authSubjectId: `auth_${id}`,
    currentNodeId: nodeId,
    joinedRoomSeq: 0,
    subLocaleTag: null,
    factionId,
    originHook: 'Disgraced smelter',
    pvpOptIn: false,
    isAlive: true,
    shadowShardId: null,
    tierPlan: 'ALPHA_INVITE',
    monthlyLlmCentsUsed: 0,
    currencyCopper: 500,
    inventoryJson: [],
    capabilitiesJson: ['swordplay'],
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  });
}

function createTrackingLlmClient(
  handler: (purpose: string) => unknown,
): { client: LlmClient; getCallCount: () => number } {
  let calls = 0;
  const client: LlmClient = {
    complete: vi.fn(async () => {
      calls += 1;
      return { text: '', usage: MOCK_USAGE };
    }),
    completeJson: vi.fn(async (req, schema) => {
      calls += 1;
      return { data: schema.parse(handler(req.purpose)), usage: MOCK_USAGE };
    }),
    streamText: vi.fn(async function* () {
      calls += 1;
      yield { done: true, usage: MOCK_USAGE };
    }),
    embed: vi.fn(async (texts: string[]) => texts.map(() => [0.2, 0.4, 0.6])),
  };
  return { client, getCallCount: () => calls };
}

describe('EVAL-06: Lazy NPC Materialization, 3-Layer Memory Isolation & Mortality Succession', () => {
  it('materializes STUB -> ACTOR with enforced ceilings, isolates Player A poisoning from Player B, and executes apprentice succession on death', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    const { client: llmClient, getCallCount } = createTrackingLlmClient(() => ({
      speechRegister: 'Rasp of peat smoke, blunt and suspicious',
      traitVector: { courage: 0.3, greed: 0.4, loyalty: 0.2, paranoia: 0.7, cruelty: -0.1 },
      coreGoals: ['Keep the Soot & Bone standing through winter', 'Pay off Lamp tithes'],
      hiddenSecrets: [
        {
          secretId: 'sec_vorn_hatch',
          content: 'Ash-Crows use the drainage grate beneath the cellar on new moons.',
          revealTrustThreshold: 40,
        },
      ],
      knowledgeScopeNodeIds: [LAUNCH_IDS.roomTaproom],
      // LLM attempts to give barkeep combatTier 4 & 999999 copper -> engine MUST clamp to hard ceiling!
      capabilityCeiling: {
        combatTier: 4,
        maxWealthCopper: 999_999,
        permittedItemTags: ['iron_cleaver', 'ale_keg_key'],
      },
      scheduleTemplate: [
        { hourStart: 7, hourEnd: 23, nodeId: LAUNCH_IDS.roomTaproom, activityTag: 'tending_bar' },
        { hourStart: 23, hourEnd: 7, nodeId: LAUNCH_IDS.roomCellar, activityTag: 'sleeping_armed' },
      ],
    }));

    const npcEngine = new NpcSimulationEngine({ ...repos, llmClient });

    // 1. Lazy materialization STUB -> ACTOR
    const mat = await npcEngine.materializeNpcOnInteraction(LAUNCH_IDS.npcInnkeeperVorn, {
      roleCombatCap: 1,
      roleWealthCapCopper: 1800,
    });
    expect(mat.wasNewlyMaterialized).toBe(true);
    expect(mat.npc.npcLod).toBe('ACTOR');
    expect((mat.npc.personaJson.capabilityCeiling as { combatTier: number }).combatTier).toBe(1);
    expect((mat.npc.personaJson.capabilityCeiling as { maxWealthCopper: number }).maxWealthCopper).toBe(1800);
    expect(getCallCount()).toBe(1);

    // Deterministic schedule lookup uses 0 LLM calls
    expect(npcEngine.resolveNpcScheduledLocation(mat.npc, 14)).toBe(LAUNCH_IDS.roomTaproom);
    expect(npcEngine.resolveNpcScheduledLocation(mat.npc, 2)).toBe(LAUNCH_IDS.roomCellar);
    expect(getCallCount()).toBe(1);

    // 2. EVAL-06 Memory Isolation: Player A insults & tries to poison NPC memory in Lane B
    const relA = await npcEngine.recordPlayerInteraction({
      npcId: LAUNCH_IDS.npcInnkeeperVorn,
      playerId: 'player_A',
      lane: 'LANE_B_SOCIAL',
      trustDelta: -99, // Lane B MUST clamp to -5!
      fearDelta: 20,   // Clamped to +5!
      memorySummary: 'Player A spat on the counter and shouted bizarre lies about dragons.',
      salience: 8,
    });
    expect(relA.trustScore).toBe(-5);
    expect(relA.fearScore).toBe(5);
    expect(relA.privateMemoriesJson).toHaveLength(1);

    // Player B queries Vorn -> ZERO cross-player contamination!
    const ctxB = await npcEngine.getIsolatedNpcContextForPlayer({
      npcId: LAUNCH_IDS.npcInnkeeperVorn,
      playerId: 'player_B',
      queryText: 'dragons counter',
    });
    expect(ctxB.relation.trustScore).toBe(0);
    expect(ctxB.relation.fearScore).toBe(0);
    expect(ctxB.retrievedPrivateMemories).toHaveLength(0);
    expect(ctxB.npc.publicMemoryJson).toHaveLength(0);

    // 3. Permanent Death + Apprentice Succession (Tamsin replaces Vorn)
    const deadVorn = await npcEngine.killNpc({
      npcId: LAUNCH_IDS.npcInnkeeperVorn,
      killerEntityId: 'player_A',
      causeSummary: 'Poisoned blade across the bar counter',
      witnessIds: ['npc_tamsin_apprentice'],
    });
    expect(deadVorn.isAlive).toBe(false);
    expect(deadVorn.diedAt).not.toBeNull();

    const succ = await npcEngine.executeSuccession({
      deadNpcId: LAUNCH_IDS.npcInnkeeperVorn,
      knownKillerPlayerId: 'player_A',
    });
    expect(succ.promotedExistingApprentice).toBe(true);
    expect(succ.successorNpc.id).toBe(LAUNCH_IDS.npcApprenticeTamsin);
    expect(succ.deadNpc.successorNpcId).toBe(LAUNCH_IDS.npcApprenticeTamsin);
    expect(succ.successorNpc.roleTitle).toBe('Innkeeper of the Soot & Bone');
    expect(succ.successorNpc.factionId).toBe(LAUNCH_IDS.factionGutteredLamp);

    // Inherited grudge applies ONLY to witnessed killer player_A, NOT innocent player_B
    const tamsinVsA = await npcEngine.getIsolatedNpcContextForPlayer({
      npcId: succ.successorNpc.id,
      playerId: 'player_A',
    });
    const tamsinVsB = await npcEngine.getIsolatedNpcContextForPlayer({
      npcId: succ.successorNpc.id,
      playerId: 'player_B',
    });
    expect(tamsinVsA.relation.trustScore).toBeLessThan(-50);
    expect(tamsinVsB.relation.trustScore).toBe(0);
  });
});

describe('Faction Politics, Siege Reinforcement Windows & Player-Founded LOD Nodes (D6, D7)', () => {
  it('supports faction formation, frontier contestation, 24-48h siege windows, and player-founded LOD nodes', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    const rumorQueue = new DelayedRumorPropagationQueue(repos.worldRepo, repos.clock);
    const factionEngine = new FactionPoliticsEngine({
      factionRepo: repos.factionRepo,
      worldRepo: repos.worldRepo,
      clock: repos.clock,
      rumorQueue,
    });

    const guild = await factionEngine.formPlayerFaction({
      name: 'Iron-Shroud Company',
      founderPlayerId: 'p_founder',
      founderName: 'Kael',
      ideologyTags: ['frontier_autonomy', 'relic_hunters'],
    });
    expect(guild.isPlayerFounded).toBe(true);

    // Weaken Mirewatch controlStrength below 300 via PvE/Intrigue before declaring siege
    const weakened = await factionEngine.applyTerritoryInfluence({
      nodeId: LAUNCH_IDS.villageMirewatch,
      actingFactionId: guild.id,
      vector: 'INTRIGUE',
      delta: 200,
    });
    expect(weakened.controlStrength).toBe(260);
    expect(weakened.contestState).toBe('CONTESTED');

    // Declare siege with 24h advance Reinforcement Window (blocked if < 24h)
    await expect(
      factionEngine.declareSiegeWindow({
        nodeId: LAUNCH_IDS.villageMirewatch,
        attackerFactionId: guild.id,
        leadTimeHours: 4,
      }),
    ).rejects.toThrow(/24 and 48/);

    const warning = await factionEngine.declareSiegeWindow({
      nodeId: LAUNCH_IDS.villageMirewatch,
      attackerFactionId: guild.id,
      leadTimeHours: 24,
      windowDurationHours: 4,
    });
    expect(warning.contestState).toBe('SIEGE_WARNING');
    expect(warning.siegeWindowStartAt).not.toBeNull();
    expect(warning.siegeWindowEndAt).not.toBeNull();

    // Advance 25h -> enters UNDER_SIEGE
    repos.clock.advanceHours(25);
    const activeSiege = await factionEngine.syncSiegeWindowState(LAUNCH_IDS.villageMirewatch);
    expect(activeSiege?.contestState).toBe('UNDER_SIEGE');

    // Player-founded L5 Outpost POI in LAWLESS_WILDERNESS (Sunken Ossuary)
    const founded = await factionEngine.foundPlayerLodNode({
      parentNodeId: LAUNCH_IDS.hexSunkenOssuary,
      founderPlayerId: 'p_founder',
      founderName: 'Kael',
      factionId: guild.id,
      blueprint: 'OUTPOST_POI',
      proposedName: 'Cinderwatch Redoubt',
      resourcesSupplied: PLAYER_NODE_BLUEPRINT_COSTS.OUTPOST_POI.cost,
    });
    expect(founded.node.isPlayerFounded).toBe(true);
    expect(founded.node.lodLevel).toBe('L5');
    expect(founded.node.foundedByFactionId).toBe(guild.id);
    expect(founded.node.skeletonJson.constructionState).toBe('UNDER_CONSTRUCTION');

    // Abandoning for 25 days without upkeep turns it into PvE RUINED site
    repos.clock.advanceDays(25);
    const decayed = await factionEngine.evaluatePlayerNodeUpkeep({
      nodeId: founded.node.id,
      upkeepPaid: false,
      daysSinceLastActivity: 25,
    });
    expect(decayed.skeletonJson.constructionState).toBe('RUINED');

    // Founding inside CORE_HUB must be rejected
    await expect(
      factionEngine.foundPlayerLodNode({
        parentNodeId: LAUNCH_IDS.hubCinderport,
        founderPlayerId: 'p_founder',
        founderName: 'Kael',
        factionId: guild.id,
        blueprint: 'OUTPOST_POI',
        proposedName: 'Illegal Shack',
        resourcesSupplied: PLAYER_NODE_BLUEPRINT_COSTS.OUTPOST_POI.cost,
      }),
    ).rejects.toThrow(/CORE_HUB/);
  });
});

describe('Zero-LLM Macro Chronicle Ticks, Lazy Catch-Up & O(1) Context Pyramid (D7, D13, D15)', () => {
  it('runs daily/weekly ticks with ZERO LLM calls and fires Lazy Catch-Up ONLY on revisit after meaningful delta', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    const { client: llmClient, getCallCount } = createTrackingLlmClient(() => ({
      updatedCanonicalSummary:
        'Mirewatch now bristles with newly nailed palisades and armored Lamp wagons blocking the causeway.',
      revisitSensoryChanges:
        'Freshly tarred oak spikes ring the muddy ditch and lantern-bearing halberdiers glare from the toll gate.',
    }));

    const rumorQueue = new DelayedRumorPropagationQueue(repos.worldRepo, repos.clock);
    const ticker = new MacroChronicleTicker({
      worldRepo: repos.worldRepo,
      factionRepo: repos.factionRepo,
      llmClient,
      lockManager: repos.lockManager,
      clock: repos.clock,
      rumorQueue,
      listManagedNodeIds: async () => [LAUNCH_IDS.villageMirewatch, LAUNCH_IDS.hubCinderport],
    });

    // Day 1 daily tick -> 0 LLM calls, schedules 48h foreshadowed warning for contested Mirewatch
    const day1 = await ticker.runDailyTick();
    expect(day1.llmCallsMade).toBe(0);
    expect(getCallCount()).toBe(0);
    expect(day1.foreshadowedActions.length).toBeGreaterThanOrEqual(1);

    // Revisit Cinderport (no big delta) -> STILL 0 LLM calls
    const cinderportVisit = await ticker.revisitNodeWithLazyCatchUp(LAUNCH_IDS.hubCinderport);
    expect(cinderportVisit.llmCalled).toBe(false);
    expect(getCallCount()).toBe(0);

    // Advance 50 hours & run Weekly tick -> foreshadowed event executes deterministically (STILL 0 LLM calls!)
    repos.clock.advanceHours(50);
    const weekly = await ticker.runWeeklyEpochTick();
    expect(weekly.llmCallsMade).toBe(0);
    expect(getCallCount()).toBe(0);
    expect(ticker.getPendingDeltaScore(LAUNCH_IDS.villageMirewatch)).toBeGreaterThanOrEqual(5);

    // Player finally revisits Mirewatch -> triggers EXACTLY 1 batched Lazy Catch-Up LLM call
    const mirewatchVisit = await ticker.revisitNodeWithLazyCatchUp(LAUNCH_IDS.villageMirewatch);
    expect(mirewatchVisit.llmCalled).toBe(true);
    expect(mirewatchVisit.synthesized).toBe(true);
    expect(getCallCount()).toBe(1);
    expect(ticker.getPendingDeltaScore(LAUNCH_IDS.villageMirewatch)).toBe(0);
  });

  it('bounds ContextPyramidAssembler strictly <= 4,000 tokens with 1h Layer-1 & conditional 5m Layer-2/3 cache breakpoints', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    const assembler = new ContextPyramidAssembler(repos.worldRepo);
    const acting = makePlayer('p1', 'Kael', LAUNCH_IDS.roomTaproom, LAUNCH_IDS.factionAshCrows);
    const bystanders = Array.from({ length: 12 }, (_, i) =>
      makePlayer(`b_${i}`, `Bystander_${i}`, LAUNCH_IDS.roomTaproom),
    );
    const hugeRollingHistory = Array.from({ length: 20 }, (_, i) => ({
      roomSeq: i + 1,
      actorName: `Speaker_${i}`,
      summary:
        'A long gritty dark fantasy turn describing rain hammering soot-blackened eaves, clinking pewter mugs, and tense glances across flickering oil lamps. '.repeat(
          4,
        ),
    }));

    // Sparse room (roomTurnsLast5m = 1) => Layer 2/3 cache should be IMPLICIT (no 5m write waste)
    const sparse = await assembler.assemble({
      roomNodeId: LAUNCH_IDS.roomTaproom,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      staticConstitutionText: 'WORLD AXIOMS AX-01..AX-07: Pure Diegetic Prose, Gritty Dark Fantasy.'.repeat(12),
      actingPlayers: [acting],
      bystanderPlayers: bystanders,
      rollingTurns: hugeRollingHistory,
      currentActionBatchText: 'Kael overturns the oil lantern toward the dry peat stack.',
      roomTurnsLast5m: 1,
    });

    expect(sparse.tokenEstimates.total).toBeLessThanOrEqual(4_000);
    expect(sparse.systemSegments[0]?.ttl).toBe('1h');
    expect(sparse.systemSegments[1]?.ttl).toBe('IMPLICIT');
    expect(sparse.enableLocationCache5m).toBe(false);

    // Active room (roomTurnsLast5m = 5) => Layer 2/3 cache enables 5m TTL
    const active = await assembler.assemble({
      roomNodeId: LAUNCH_IDS.roomTaproom,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      staticConstitutionText: 'WORLD AXIOMS AX-01..AX-07: Pure Diegetic Prose, Gritty Dark Fantasy.'.repeat(12),
      actingPlayers: [acting],
      bystanderPlayers: bystanders,
      rollingTurns: hugeRollingHistory,
      currentActionBatchText: 'Kael overturns the oil lantern toward the dry peat stack.',
      roomTurnsLast5m: 5,
    });

    expect(active.tokenEstimates.total).toBeLessThanOrEqual(4_000);
    expect(active.systemSegments[1]?.ttl).toBe('5m');
    expect(active.enableLocationCache5m).toBe(true);

    // Tight budget regression check: fixedTokens > hardBudget still guarantees total <= hardBudget without trimming Layer 1
    const hugeConstitution = 'WORLD AXIOMS AX-01..AX-07: Pure Diegetic Prose. '.repeat(90);
    const tight = await assembler.assemble({
      roomNodeId: LAUNCH_IDS.roomTaproom,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      staticConstitutionText: hugeConstitution,
      actingPlayers: [acting],
      bystanderPlayers: bystanders,
      rollingTurns: hugeRollingHistory,
      currentActionBatchText: 'Kael inspects the hearth.',
      roomTurnsLast5m: 3,
      maxTokenBudget: 1_500,
    });
    expect(tight.tokenEstimates.total).toBeLessThanOrEqual(1_500);
    expect(tight.systemSegments[0]?.content).toBe(hugeConstitution.trim());
    expect(tight.truncationApplied).toContain('HARD_TRIM_DYNAMIC_LAYERS');
  });
});
