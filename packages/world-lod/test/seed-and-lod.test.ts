import { describe, expect, it, vi } from 'vitest';
import {
  classifyManaDensityBand,
  type LlmClient,
  type LlmUsageReceipt,
} from '@pjow/shared-contracts';
import {
  LAUNCH_IDS,
  LazyLodMaterializer,
  areLtreeSiblings,
  computeAmbientManaDensity,
  createInMemoryWorldRepos,
  describeManaDensityDiegetically,
  getAncestorLtreePaths,
  getLtreeDepth,
  getLtreeLodLevel,
  isLtreeAncestor,
  seedLaunchCountry,
} from '../src/index.js';

const MOCK_USAGE: LlmUsageReceipt = {
  provider: 'mock',
  modelId: 'mock-mid-creative',
  inputTokens: 900,
  cachedReadTokens: 600,
  cacheWriteTokens: 0,
  outputTokens: 350,
  thinkingTokens: 0,
  costMicroUsd: 400,
  latencyMs: 35,
  wasRefusalFallback: false,
};

function createStubLlmClient(
  jsonHandler: (req: Parameters<LlmClient['completeJson']>[0]) => Promise<unknown>,
): LlmClient {
  return {
    complete: vi.fn(async () => ({ text: '', usage: MOCK_USAGE })),
    completeJson: vi.fn(async (req, schema) => {
      const raw = await jsonHandler(req);
      return { data: schema.parse(raw), usage: MOCK_USAGE };
    }),
    streamText: vi.fn(async function* () {
      yield { done: true, usage: MOCK_USAGE };
    }),
    embed: vi.fn(async (texts: string[]) => texts.map(() => [0.1, 0.2, 0.3])),
  };
}

describe('Launch Country Seed, ltree & Ambient Mana (D4, D8, D14)', () => {
  it('seeds Ashveil March idempotently with Elastic Hub & Frontier topology and 4 factions', async () => {
    const repos = createInMemoryWorldRepos();
    const first = await seedLaunchCountry(repos);
    const second = await seedLaunchCountry(repos);

    expect(first.nodes.length).toBe(second.nodes.length);
    const allNodes = await repos.worldRepo.listAllNodes();
    expect(allNodes.length).toBe(first.nodes.length);

    const regions = allNodes.filter((n) => n.lodLevel === 'L2');
    const coreHubs = allNodes.filter((n) => n.lodLevel === 'L3' && n.mutabilityZone === 'CORE_HUB');
    const paleDominion = await repos.worldRepo.getNodeById(LAUNCH_IDS.countryPaleDominion);

    expect(regions).toHaveLength(4);
    expect(coreHubs).toHaveLength(2);
    expect(paleDominion?.lodState).toBe('STUBBED');
    expect(first.factions).toHaveLength(4);
    expect(first.territories).toHaveLength(4);
  });

  it('classifies canonical ambient_mana_density bands and renders pure diegetic prose with ZERO raw numbers', () => {
    const samples = [2.2, 10.0, 28.5, 112.0];
    expect(samples.map(classifyManaDensityBand)).toEqual(['ARID', 'NORMAL', 'DENSE', 'SATURATED']);

    for (const density of samples) {
      const prose = describeManaDensityDiegetically(density);
      expect(prose.length).toBeGreaterThan(20);
      expect(prose).not.toMatch(/\d/);
      expect(prose.toLowerCase()).not.toContain('mp/cm');
    }

    const computed = computeAmbientManaDensity({ biome: 'bleakspire_wastes', seedHash: 42 });
    expect(computed).toBeGreaterThanOrEqual(0.5);
    expect(computed).toBeLessThanOrEqual(200.0);
  });

  it('evaluates PostgreSQL ltree path helpers accurately', () => {
    const path = 'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_soot_and_bone.rm_taproom';
    expect(getLtreeDepth(path)).toBe(5);
    expect(getLtreeLodLevel(path)).toBe('L5');
    expect(getAncestorLtreePaths(path)).toEqual([
      'w_ashen',
      'w_ashen.c_ashveil',
      'w_ashen.c_ashveil.r_ashfen',
      'w_ashen.c_ashveil.r_ashfen.v_mirewatch',
      'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_soot_and_bone',
      path,
    ]);
    expect(isLtreeAncestor('w_ashen.c_ashveil', path)).toBe(true);
    expect(isLtreeAncestor('w_ashen.c_pale_dominion', path)).toBe(false);
    expect(
      areLtreeSiblings(
        'w_ashen.c_ashveil.r_ashfen.v_mirewatch',
        'w_ashen.c_ashveil.r_ashfen.v_saltford',
      ),
    ).toBe(true);
  });
});

describe('EVAL-05: Lazy LOD Materializer, Single-Flight Lock & Anti-Retcon', () => {
  it('invokes LlmClient EXACTLY ONCE under 10 concurrent arrivals and batches L5+L6 rooms', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    let llmInvocations = 0;
    let capturedEnvelope: Record<string, unknown> | null = null;

    const llmClient = createStubLlmClient(async (req) => {
      llmInvocations += 1;
      const parsedPayload = JSON.parse(req.userPayload) as {
        constraintEnvelope: Record<string, unknown>;
      };
      capturedEnvelope = parsedPayload.constraintEnvelope;
      // Simulate realistic network delay so all 10 concurrent requests contend on the lock
      await new Promise((resolve) => setTimeout(resolve, 25));

      return {
        name: 'The Rusted Peat Kiln',
        epithet: 'Where Ash Turns to Iron',
        architectureMotif: 'riveted iron dome over sunken brick flues',
        sensoryBaseline: 'Choking peat fumes pour through cracked iron dampers above glowing char-pits.',
        localHistoryBrief: 'Built during the Cinder Succession to dry marsh-peat for Lamp patrols.',
        canonicalSummary: 'A smoking iron-banded peat kiln on the edge of Mirewatch.',
        deviationsFromParent: [
          {
            parentNorm: 'Lamp tithe inspection',
            localOverride: 'Smuggles bone-char bricks after dusk',
            concealmentMethod: 'False bottom slag carts',
          },
        ],
        proposedStubs: [],
        batchedRooms: [
          {
            slug: 'rm_kiln_yard',
            name: 'The Ash-Choked Kiln Yard',
            sensoryBaseline: 'Wet peat bricks stack beneath dripping eaves.',
            visibleProps: ['slag_carts', 'iron_shovels'],
            canonicalSummary: 'Outer yard of the Rusted Peat Kiln.',
            connectsToSlugs: ['rm_firing_pit'],
          },
          {
            slug: 'rm_firing_pit',
            name: 'The Sunken Firing Pit',
            sensoryBaseline: 'Heat shimmers off blackened brick arches.',
            visibleProps: ['damped_flues', 'smuggler_hatch'],
            canonicalSummary: 'Inner firing chamber of the Rusted Peat Kiln.',
            connectsToSlugs: ['rm_kiln_yard'],
          },
        ],
        npcStubs: [
          {
            name: 'Orlan Drek',
            roleTitle: 'Kiln Master',
            roomSlug: 'rm_firing_pit',
            stubTags: ['soot-lunged', 'suspicious', 'indebted'],
          },
        ],
      };
    });

    const materializer = new LazyLodMaterializer({
      ...repos,
      llmClient,
    });

    // 10 concurrent player arrivals at STUBBED L5 POI
    const results = await Promise.all(
      Array.from({ length: 10 }, () => materializer.materializeNode(LAUNCH_IDS.poiRustedKiln)),
    );

    expect(llmInvocations).toBe(1);
    expect(results.filter((r) => r.wasNewlyMaterialized)).toHaveLength(1);
    expect(results.every((r) => r.node.lodState === 'MATERIALIZED')).toBe(true);

    // Batched L6 rooms + internal edge + Tier-1 NPC stub + structured skinJson.props created in that single call
    const createdRooms = await repos.worldRepo.getChildren(LAUNCH_IDS.poiRustedKiln);
    expect(createdRooms).toHaveLength(2);
    expect(createdRooms.every((r) => r.lodLevel === 'L6' && r.lodState === 'MATERIALIZED')).toBe(true);
    const kilnYardProps = createdRooms[0]?.skinJson.props as Array<{ propId: string; name: string; tags: string[] }>;
    expect(Array.isArray(kilnYardProps)).toBe(true);
    expect(kilnYardProps.some((p) => p.propId === 'iron_shovels' && p.tags.includes('metallic'))).toBe(true);

    // Seeded taproom also exposes structured props for AX-04 Material Chemistry interop
    const taproom = await repos.worldRepo.getNodeById(LAUNCH_IDS.roomTaproom);
    const taproomProps = taproom?.skinJson.props as Array<{ propId: string; name: string; tags: string[] }>;
    expect(taproomProps.some((p) => p.propId === 'oil_lanterns' && p.tags.includes('flammable'))).toBe(true);
    expect(taproomProps.some((p) => p.propId === 'hearth_grate' && p.tags.includes('ignition'))).toBe(true);

    const firstRoomEdges = await repos.worldRepo.getEdgesFrom(createdRooms[0]!.id);
    expect(firstRoomEdges).toHaveLength(1);

    // Ancestor constraints inherited cleanly with zero retcon + sibling dedup populated
    expect(capturedEnvelope).not.toBeNull();
    const env = capturedEnvelope as unknown as {
      mutabilityZone: string;
      hardInvariants: { ambientManaBand: string; countryLaws: string[] };
      forbiddenNamesAndTropes: string[];
      neighborHalo1Hop: Array<{ name: string }>;
    };
    expect(env.mutabilityZone).toBe('CIVILIZED_FRONTIER');
    expect(env.hardInvariants.ambientManaBand).toBe('DENSE');
    expect(env.hardInvariants.countryLaws.length).toBeGreaterThan(0);
    expect(env.forbiddenNamesAndTropes).toContain('The Soot & Bone Inn');
    expect(env.neighborHalo1Hop.some((n) => n.name === 'The Soot & Bone Inn')).toBe(true);
  });

  it('disambiguates sibling name collisions and enforces population-gated expansion + boss lair instancing', async () => {
    const repos = createInMemoryWorldRepos();
    await seedLaunchCountry(repos);

    // Force LLM to try reusing sibling name "Mirewatch" when materializing Saltford Crossing
    const llmClient = createStubLlmClient(async () => ({
      name: 'Mirewatch',
      epithet: 'Duplicate Attempt',
      architectureMotif: 'rotten ferry pilings',
      sensoryBaseline: 'Bog fog drifts over greased hemp ferry cables.',
      localHistoryBrief: 'Ferry crossing built atop sunken oak piers.',
      canonicalSummary: 'Fogbound ferry crossing on Ashfen.',
      deviationsFromParent: [],
      proposedStubs: [
        { slug: 'p_ferry_shack', name: 'The Rope-House', summary: 'Toll shack', tags: ['smugglers'] },
      ],
      batchedRooms: [],
      npcStubs: [],
    }));

    const materializer = new LazyLodMaterializer({ ...repos, llmClient });
    const res = await materializer.materializeNode(LAUNCH_IDS.villageSaltford);
    expect(res.node.name).not.toBe('Mirewatch');
    expect(res.createdChildren).toHaveLength(1);
    expect(res.createdChildren[0]?.lodState).toBe('STUBBED');

    // Population-gated horizontal Country unlock check (D4)
    expect(
      materializer.evaluateHorizontalCountryUnlock({ activeDau: 50, activeRegionCount: 4 }).unlocked,
    ).toBe(false);
    expect(
      materializer.evaluateHorizontalCountryUnlock({ activeDau: 140, activeRegionCount: 4 }).unlocked,
    ).toBe(true);

    // Instanced Major Boss Lair factory
    const instance = await materializer.instantiateBossLairInstance({
      templateNodeId: LAUNCH_IDS.poiAshKingVault,
      partyId: 'party_iron_wolves',
      partyPlayerIds: ['p1', 'p2', 'p3'],
    });
    expect(instance.templateNodeId).toBe(LAUNCH_IDS.poiAshKingVault);
    expect(instance.instancedNode.id).not.toBe(LAUNCH_IDS.poiAshKingVault);
    expect(instance.instancedNode.isInstancedTemplate).toBe(false);
  });
});
