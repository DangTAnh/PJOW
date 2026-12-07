import {
  CanonicalFactSchema,
  FactionSchema,
  FactionTerritorySchema,
  NpcRecordSchema,
  WorldEdgeSchema,
  WorldNodeSchema,
  type CanonicalFact,
  type ClockPort,
  type Faction,
  type FactionRepository,
  type FactionTerritory,
  type NpcRecord,
  type NpcRepository,
  type WorldEdge,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';
import { deterministicSeedHash } from '../lod/ltree.js';

export const LAUNCH_IDS = {
  world: 'node_w_ashen',
  countryAshveil: 'node_c_ashveil',
  countryPaleDominion: 'node_c_pale_dominion',
  regionCinderBasin: 'node_r_cinder_basin',
  regionAshfen: 'node_r_ashfen',
  regionIronhollow: 'node_r_ironhollow',
  regionBleakspire: 'node_r_bleakspire',
  hubCinderport: 'node_t_cinderport',
  hubIronkeep: 'node_t_ironkeep',
  districtSlaughterRow: 'node_d_slaughter_row',
  villageMirewatch: 'node_v_mirewatch',
  villageSaltford: 'node_v_saltford',
  hexSunkenOssuary: 'node_x_sunken_ossuary',
  poiBlackLedgerHall: 'node_p_black_ledger_hall',
  roomContractHall: 'node_rm_contract_hall',
  poiSootAndBone: 'node_p_soot_and_bone',
  roomTaproom: 'node_rm_taproom',
  roomCellar: 'node_rm_cellar',
  poiRustedKiln: 'node_p_rusted_kiln',
  poiAshKingVault: 'node_p_ash_king_vault',
  factionBloodTithe: 'fac_blood_tithe',
  factionGutteredLamp: 'fac_guttered_lamp',
  factionBlackIron: 'fac_black_iron',
  factionAshCrows: 'fac_ash_crows',
  npcInnkeeperVorn: 'npc_vorn_innkeeper',
  npcApprenticeTamsin: 'npc_tamsin_apprentice',
  npcBrokerMirella: 'npc_mirella_broker',
} as const;

export interface LaunchCountrySeedResult {
  nodes: WorldNode[];
  edges: WorldEdge[];
  factions: Faction[];
  territories: FactionTerritory[];
  facts: CanonicalFact[];
  npcs: NpcRecord[];
}

export interface LaunchSeedRepos {
  worldRepo: WorldRepository;
  npcRepo: NpcRepository;
  factionRepo: FactionRepository;
  clock?: ClockPort;
}

/**
 * Idempotent Launch Country Seed ("Elastic Hub & Frontier", D4):
 * - 1 active Gritty Dark Fantasy Country (Ashveil March) + 1 population-gated STUBBED Country (Pale Dominion)
 * - 4 Regions (Cinder Basin, Ashfen, Ironhollow, Bleakspire Wastes)
 * - 2 CORE_HUB cities (Cinderport, Ironkeep Citadel)
 * - Starter L4 districts/villages/hex, L5 POIs (including 1 STUBBED POI & 1 Boss Lair template), L6 rooms
 * - Parent-owned road/trade graph (world_edges) with 1:1 real-time travel & rumor latency
 * - 4 starter NPC factions & faction_territories
 */
export async function seedLaunchCountry(
  repos: LaunchSeedRepos,
  worldSeed = 'pjow-ashveil-alpha-01',
): Promise<LaunchCountrySeedResult> {
  const nowIso = (repos.clock?.now() ?? new Date('2026-12-01T12:00:00.000Z')).toISOString();

  const makeNode = (
    input: Omit<WorldNode, 'seedHash' | 'createdAt' | 'updatedAt' | 'roomEpoch' | 'roomSeq' | 'macroTickVersion' | 'lastVisitedAt' | 'isInstancedTemplate' | 'isPlayerFounded' | 'foundedByFactionId' | 'constraintEnvelope' | 'ambientFlagsJson'> &
      Partial<Pick<WorldNode, 'isInstancedTemplate' | 'isPlayerFounded' | 'foundedByFactionId' | 'constraintEnvelope' | 'ambientFlagsJson' | 'roomSeq'>>,
  ): WorldNode =>
    WorldNodeSchema.parse({
      ...input,
      isInstancedTemplate: input.isInstancedTemplate ?? false,
      isPlayerFounded: input.isPlayerFounded ?? false,
      foundedByFactionId: input.foundedByFactionId ?? null,
      constraintEnvelope: input.constraintEnvelope ?? {},
      ambientFlagsJson: input.ambientFlagsJson ?? {},
      seedHash: deterministicSeedHash(`${worldSeed}:${input.path}`),
      roomEpoch: 1,
      roomSeq: input.roomSeq ?? 0,
      macroTickVersion: 0,
      lastVisitedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

  const nodes: WorldNode[] = [
    // L0 World
    makeNode({
      id: LAUNCH_IDS.world,
      slug: 'w_ashen',
      name: 'The Ashen Continent',
      lodLevel: 'L0',
      path: 'w_ashen',
      parentId: null,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 12.0,
      skeletonJson: {
        biome: 'continental',
        climate: 'ash_winter_temperate',
        currency: 'copper_bits',
        worldTone: 'GRITTY_DARK_FANTASY_M',
      },
      skinJson: {
        canonicalSummary:
          'A scarred continent where spent empires cling to black-stone ports while dense ash-fens and mana-saturated wastes swallow the frontier.',
      },
    }),

    // L1 Active Launch Country
    makeNode({
      id: LAUNCH_IDS.countryAshveil,
      slug: 'c_ashveil',
      name: 'Ashveil March',
      lodLevel: 'L1',
      path: 'w_ashen.c_ashveil',
      parentId: LAUNCH_IDS.world,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 11.5,
      skeletonJson: {
        biome: 'temperate_ash_march',
        climate: 'cold_damp_ashfall',
        currency: 'copper_bits',
        phonemeStyle: 'harsh Germanic/Slavic consonant clusters (Vorn, Kael, Mirewatch, Valdris)',
        countryLaws: [
          'Unlicensed blood-rituals inside walled hubs carry summary execution.',
          'Tithe-evaders forfeit guild charter and frontier protection.',
          'Dead-men debts pass to kin or faction guarantors.',
        ],
        warStatus: 'SKIRMISH',
        populationThresholdUnlocked: true,
      },
      skinJson: {
        canonicalSummary:
          'Ashveil March is a hollowed border kingdom ruled by an uneasy triumvirate of tax-barons, lamp-clerics, and black-iron smelters after the Cinder Succession.',
      },
    }),

    // L1 Population-Gated Horizontal Expansion Country (STUBBED)
    makeNode({
      id: LAUNCH_IDS.countryPaleDominion,
      slug: 'c_pale_dominion',
      name: 'The Pale Dominion',
      lodLevel: 'L1',
      path: 'w_ashen.c_pale_dominion',
      parentId: LAUNCH_IDS.world,
      lodState: 'STUBBED',
      mutabilityZone: 'LAWLESS_WILDERNESS',
      ambientManaDensity: 34.0,
      skeletonJson: {
        biome: 'frost_tundra',
        climate: 'glacial_blight',
        currency: 'bone_scrip',
        phonemeStyle: 'sibilant icy cadence (Syr, Khol, Vesh)',
        populationGateMinDau: 120,
        populationThresholdUnlocked: false,
      },
      skinJson: {
        canonicalSummary:
          'A quarantined northern dominion sealed behind icebound passes; only smugglers and frost-bitten couriers whisper of its necromantic courts.',
      },
    }),

    // L2 Region 1: Cinder Basin (CORE_HUB region)
    makeNode({
      id: LAUNCH_IDS.regionCinderBasin,
      slug: 'r_cinder_basin',
      name: 'Cinder Basin',
      lodLevel: 'L2',
      path: 'w_ashen.c_ashveil.r_cinder_basin',
      parentId: LAUNCH_IDS.countryAshveil,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 10.0,
      skeletonJson: {
        biome: 'cinder_basin',
        coords: { x: 0, y: 0 },
        prosperityIndex: 72,
        securityIndex: 92,
        poiSlotBudget: 6,
      },
      skinJson: {
        canonicalSummary:
          'Basalt terraces and soot-blackened canals encircling Cinderport, patrolled relentlessly by halberdiers of the Blood-Tithe Council.',
      },
    }),

    // L2 Region 2: Ashfen Border (CIVILIZED_FRONTIER, Dense Mana)
    makeNode({
      id: LAUNCH_IDS.regionAshfen,
      slug: 'r_ashfen',
      name: 'Ashfen Marches',
      lodLevel: 'L2',
      path: 'w_ashen.c_ashveil.r_ashfen',
      parentId: LAUNCH_IDS.countryAshveil,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 28.5,
      skeletonJson: {
        biome: 'ash_marsh',
        coords: { x: 1, y: 0 },
        prosperityIndex: 42,
        securityIndex: 48,
        poiSlotBudget: 8,
      },
      skinJson: {
        canonicalSummary:
          'Peat bogs and drowned causeways east of Cinderport where lantern-wardens tax peat-cutters and frontier villages teeter between rival factions.',
      },
    }),

    // L2 Region 3: Ironhollow (CIVILIZED_FRONTIER, Arid Mana)
    makeNode({
      id: LAUNCH_IDS.regionIronhollow,
      slug: 'r_ironhollow',
      name: 'Ironhollow Quarries',
      lodLevel: 'L2',
      path: 'w_ashen.c_ashveil.r_ironhollow',
      parentId: LAUNCH_IDS.countryAshveil,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 3.6,
      skeletonJson: {
        biome: 'iron_quarry',
        coords: { x: -1, y: 1 },
        prosperityIndex: 58,
        securityIndex: 62,
        poiSlotBudget: 6,
      },
      skinJson: {
        canonicalSummary:
          'Deep strip-mines veined with lead and cold iron that deaden ambient mana, worked by debt-bound miners under the Black-Iron Smelters Guild.',
      },
    }),

    // L2 Region 4: Bleakspire Wastes (LAWLESS_WILDERNESS, Saturated Mana)
    makeNode({
      id: LAUNCH_IDS.regionBleakspire,
      slug: 'r_bleakspire',
      name: 'Bleakspire Wastes',
      lodLevel: 'L2',
      path: 'w_ashen.c_ashveil.r_bleakspire',
      parentId: LAUNCH_IDS.countryAshveil,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'LAWLESS_WILDERNESS',
      ambientManaDensity: 84.0,
      skeletonJson: {
        biome: 'bleakspire_wastes',
        coords: { x: 2, y: 1 },
        prosperityIndex: 10,
        securityIndex: 5,
        poiSlotBudget: 10,
      },
      skinJson: {
        canonicalSummary:
          'Shattered obsidian needles and ash-choked craters saturated with hostile mana pressure; no writ of law reaches beyond its bone cairns.',
      },
    }),

    // L3 Magnetic Hub 1: Cinderport (CORE_HUB)
    makeNode({
      id: LAUNCH_IDS.hubCinderport,
      slug: 't_cinderport',
      name: 'Cinderport',
      lodLevel: 'L3',
      path: 'w_ashen.c_ashveil.r_cinder_basin.t_cinderport',
      parentId: LAUNCH_IDS.regionCinderBasin,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 10.0,
      skeletonJson: {
        biome: 'coastal_port',
        populationCrowdCount: 18000,
        prosperityIndex: 78,
        securityIndex: 96,
        structuralIntegrity: 100,
        poiSlotBudget: 8,
      },
      skinJson: {
        canonicalSummary:
          'Ashveil’s black-stone trade capital: fog-choked piers, debt-courts, contract halls, and ruthless watchmen keeping blood off the cobbles.',
      },
    }),

    // L3 Magnetic Hub 2: Ironkeep Citadel (CORE_HUB)
    makeNode({
      id: LAUNCH_IDS.hubIronkeep,
      slug: 't_ironkeep',
      name: 'Ironkeep Citadel',
      lodLevel: 'L3',
      path: 'w_ashen.c_ashveil.r_ironhollow.t_ironkeep',
      parentId: LAUNCH_IDS.regionIronhollow,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 8.5,
      skeletonJson: {
        biome: 'iron_quarry',
        populationCrowdCount: 7500,
        prosperityIndex: 70,
        securityIndex: 90,
        structuralIntegrity: 100,
        poiSlotBudget: 6,
      },
      skinJson: {
        canonicalSummary:
          'A terraced foundry fortress overlooking the Ironhollow pits, famed for lead-lined vaults and cold-forged armor.',
      },
    }),

    // L4 District in Cinderport
    makeNode({
      id: LAUNCH_IDS.districtSlaughterRow,
      slug: 'd_slaughter_row',
      name: 'Slaughter Row',
      lodLevel: 'L4',
      path: 'w_ashen.c_ashveil.r_cinder_basin.t_cinderport.d_slaughter_row',
      parentId: LAUNCH_IDS.hubCinderport,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 9.8,
      skeletonJson: {
        biome: 'coastal_port',
        populationCrowdCount: 1400,
        structuralIntegrity: 100,
        poiSlotBudget: 5,
      },
      skinJson: {
        canonicalSummary:
          'A rain-slicked mercenary and contract quarter reeking of wet wool, tallow smoke, and ink where faction fixers recruit blade-hands.',
      },
    }),

    // L4 Frontier Village (MATERIALIZED, Contestible)
    makeNode({
      id: LAUNCH_IDS.villageMirewatch,
      slug: 'v_mirewatch',
      name: 'Mirewatch',
      lodLevel: 'L4',
      path: 'w_ashen.c_ashveil.r_ashfen.v_mirewatch',
      parentId: LAUNCH_IDS.regionAshfen,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 26.0,
      skeletonJson: {
        biome: 'ash_marsh',
        populationCrowdCount: 340,
        prosperityIndex: 38,
        securityIndex: 42,
        structuralIntegrity: 85,
        poiSlotBudget: 5,
        assignedTwists: ['tax_collector_vanished', 'peat_kiln_monopoly'],
      },
      skinJson: {
        canonicalSummary:
          'A stilted timber-and-mud frontier village guarding the eastern causeway; oil-lamps sputter against dense fen-mist while factions vie for its loyalty.',
      },
    }),

    // L4 Frontier Village (STUBBED for lazy LOD testing)
    makeNode({
      id: LAUNCH_IDS.villageSaltford,
      slug: 'v_saltford',
      name: 'Saltford Crossing',
      lodLevel: 'L4',
      path: 'w_ashen.c_ashveil.r_ashfen.v_saltford',
      parentId: LAUNCH_IDS.regionAshfen,
      lodState: 'STUBBED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 31.0,
      skeletonJson: {
        biome: 'ash_marsh',
        populationCrowdCount: 190,
        prosperityIndex: 30,
        securityIndex: 25,
        structuralIntegrity: 75,
        poiSlotBudget: 4,
      },
      skinJson: {
        canonicalSummary: 'A fog-bound ferry hamlet rumored to smuggle untaxed ash-salt across the fen.',
      },
    }),

    // L4 Wilderness Hex (LAWLESS_WILDERNESS, Saturated Mana)
    makeNode({
      id: LAUNCH_IDS.hexSunkenOssuary,
      slug: 'x_sunken_ossuary',
      name: 'Sunken Ossuary Wastes',
      lodLevel: 'L4',
      path: 'w_ashen.c_ashveil.r_bleakspire.x_sunken_ossuary',
      parentId: LAUNCH_IDS.regionBleakspire,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'LAWLESS_WILDERNESS',
      ambientManaDensity: 112.0,
      skeletonJson: {
        biome: 'sunken_ossuary',
        populationCrowdCount: 0,
        prosperityIndex: 5,
        securityIndex: 0,
        structuralIntegrity: 60,
        poiSlotBudget: 6,
      },
      skinJson: {
        canonicalSummary:
          'Collapsed rib-vaults jutting from vitreous ash where saturated mana twists corpses and ancient relics alike.',
      },
    }),

    // L5 POI in Cinderport: Black Ledger Guildhall
    makeNode({
      id: LAUNCH_IDS.poiBlackLedgerHall,
      slug: 'p_black_ledger_hall',
      name: 'The Black Ledger Hall',
      lodLevel: 'L5',
      path: 'w_ashen.c_ashveil.r_cinder_basin.t_cinderport.d_slaughter_row.p_black_ledger_hall',
      parentId: LAUNCH_IDS.districtSlaughterRow,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 10.2,
      skeletonJson: {
        biome: 'coastal_port',
        structuralIntegrity: 100,
        poiSlotBudget: 3,
      },
      skinJson: {
        canonicalSummary:
          'A slate-roofed brokerage house where rival factions post blood-writs, escort bounties, and frontier reclamation charters.',
      },
    }),

    // L6 Room in Black Ledger Hall
    makeNode({
      id: LAUNCH_IDS.roomContractHall,
      slug: 'rm_contract_hall',
      name: 'The Contract Nave',
      lodLevel: 'L6',
      path: 'w_ashen.c_ashveil.r_cinder_basin.t_cinderport.d_slaughter_row.p_black_ledger_hall.rm_contract_hall',
      parentId: LAUNCH_IDS.poiBlackLedgerHall,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CORE_HUB',
      ambientManaDensity: 10.2,
      skeletonJson: {
        biome: 'coastal_port',
        structuralIntegrity: 100,
      },
      skinJson: {
        sensoryBaseline:
          'Iron braziers hiss under damp salt drafts; parchment writs pinned with bone nails rattle along a scarred oak gallery.',
        visibleProps: ['iron_contract_board', 'coal_brazier', 'wax_seal_desk'],
        props: [
          { propId: 'iron_contract_board', name: 'Iron Contract Board', tags: ['metallic', 'wood', 'solid'] },
          { propId: 'coal_brazier', name: 'Glowing Coal Brazier', tags: ['ignition', 'metallic', 'hot'] },
          { propId: 'wax_seal_desk', name: 'Wax-Stained Oak Desk', tags: ['wood', 'flammable', 'solid'] },
        ],
        canonicalSummary: 'Main contract hall of the Black Ledger inside Cinderport.',
      },
    }),

    // L5 POI in Mirewatch: The Soot & Bone Inn
    makeNode({
      id: LAUNCH_IDS.poiSootAndBone,
      slug: 'p_soot_and_bone',
      name: 'The Soot & Bone Inn',
      lodLevel: 'L5',
      path: 'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_soot_and_bone',
      parentId: LAUNCH_IDS.villageMirewatch,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 24.0,
      skeletonJson: {
        biome: 'ash_marsh',
        structuralIntegrity: 88,
        poiSlotBudget: 3,
      },
      skinJson: {
        canonicalSummary:
          'A leaning timber tavern smelling of peat smoke, watered ale, and wet steel—the gossip hub of Mirewatch.',
      },
    }),

    // L6 Room: Taproom
    makeNode({
      id: LAUNCH_IDS.roomTaproom,
      slug: 'rm_taproom',
      name: 'The Soot & Bone Taproom',
      lodLevel: 'L6',
      path: 'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_soot_and_bone.rm_taproom',
      parentId: LAUNCH_IDS.poiSootAndBone,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 24.0,
      skeletonJson: {
        biome: 'ash_marsh',
        structuralIntegrity: 88,
      },
      skinJson: {
        sensoryBaseline:
          'Low blackened rafters trap peat smoke above gouged pine tables; tallow candles sputter beside a barred cellar hatch.',
        visibleProps: ['gouged_bar_counter', 'oil_lanterns', 'barred_cellar_hatch', 'hearth_grate'],
        props: [
          { propId: 'gouged_bar_counter', name: 'Gouged Pine Bar Counter', tags: ['wood', 'flammable', 'solid'] },
          { propId: 'oil_lanterns', name: 'Hanging Oil Lanterns', tags: ['flammable', 'oil_soaked', 'fragile', 'ignition'] },
          { propId: 'barred_cellar_hatch', name: 'Barred Oak Cellar Hatch', tags: ['wood', 'iron_bound', 'door'] },
          { propId: 'hearth_grate', name: 'Smoldering Peat Hearth Grate', tags: ['ignition', 'metallic', 'hot'] },
        ],
        canonicalSummary: 'Smoky frontier taproom of the Soot & Bone Inn in Mirewatch.',
      },
    }),

    // L6 Room: Smuggler Cellar
    makeNode({
      id: LAUNCH_IDS.roomCellar,
      slug: 'rm_cellar',
      name: 'The Damp Smuggler Cellar',
      lodLevel: 'L6',
      path: 'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_soot_and_bone.rm_cellar',
      parentId: LAUNCH_IDS.poiSootAndBone,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 29.0,
      skeletonJson: {
        biome: 'ash_marsh',
        structuralIntegrity: 84,
      },
      skinJson: {
        sensoryBaseline:
          'Fen-water beads down mossy brick walls behind salt-casks; a low drainage grate breathes cold marsh air.',
        visibleProps: ['brine_casks', 'rusted_drain_grate', 'hidden_ledger_chest'],
        props: [
          { propId: 'brine_casks', name: 'Salt-Brine Oak Casks', tags: ['wood', 'wet', 'heavy'] },
          { propId: 'rusted_drain_grate', name: 'Rusted Iron Drain Grate', tags: ['metallic', 'corroded', 'passage'] },
          { propId: 'hidden_ledger_chest', name: 'Ironbound Smuggler Chest', tags: ['wood', 'metallic', 'locked'] },
        ],
        canonicalSummary: 'Flooded cellar beneath the Soot & Bone used by Ash-Crow smugglers.',
      },
    }),

    // L5 STUBBED POI in Mirewatch (ready for batched L5+L6 lazy materialization!)
    makeNode({
      id: LAUNCH_IDS.poiRustedKiln,
      slug: 'p_rusted_kiln',
      name: 'The Rusted Peat Kiln',
      lodLevel: 'L5',
      path: 'w_ashen.c_ashveil.r_ashfen.v_mirewatch.p_rusted_kiln',
      parentId: LAUNCH_IDS.villageMirewatch,
      lodState: 'STUBBED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      ambientManaDensity: 27.5,
      skeletonJson: {
        biome: 'ash_marsh',
        structuralIntegrity: 70,
        poiSlotBudget: 4,
      },
      skinJson: {
        canonicalSummary: 'An iron-banded char kiln on Mirewatch’s edge where bone-ash is pressed into fuel.',
      },
    }),

    // L5 Optional Instanced Major Boss Lair Template (D4)
    makeNode({
      id: LAUNCH_IDS.poiAshKingVault,
      slug: 'p_ash_king_vault',
      name: 'Vault of the Cinder-Sovereign',
      lodLevel: 'L5',
      path: 'w_ashen.c_ashveil.r_bleakspire.x_sunken_ossuary.p_ash_king_vault',
      parentId: LAUNCH_IDS.hexSunkenOssuary,
      lodState: 'MATERIALIZED',
      mutabilityZone: 'LAWLESS_WILDERNESS',
      isInstancedTemplate: true,
      ambientManaDensity: 145.0,
      skeletonJson: {
        biome: 'sunken_ossuary',
        structuralIntegrity: 100,
        bossTier: 'WORLD_MAJOR',
      },
      skinJson: {
        canonicalSummary:
          'A sealed basalt reliquary humming with suffocating mana pressure where the undying Cinder-Sovereign sits enthroned.',
      },
    }),
  ];

  const makeEdge = (
    input: Omit<WorldEdge, 'createdAt' | 'isBidirectional' | 'directionHint' | 'contractJson'> &
      Partial<Pick<WorldEdge, 'isBidirectional' | 'directionHint' | 'contractJson'>>,
  ): WorldEdge =>
    WorldEdgeSchema.parse({
      ...input,
      isBidirectional: input.isBidirectional ?? true,
      directionHint: input.directionHint ?? null,
      contractJson: input.contractJson ?? {},
      createdAt: nowIso,
    });

  const edges: WorldEdge[] = [
    makeEdge({
      id: 'edge_cinderport_mirewatch',
      ownerParentId: LAUNCH_IDS.countryAshveil,
      fromNodeId: LAUNCH_IDS.hubCinderport,
      toNodeId: LAUNCH_IDS.villageMirewatch,
      edgeType: 'CAUSEWAY_ROAD',
      directionHint: 'east',
      travelSecondsRealtime: 1800,
      rumorLatencySeconds: 3600,
      contractJson: {
        borderFeature: 'sunken_stone_causeway',
        hazard: 'toll_bandits_in_fog',
        landmark: 'drowned_gallows_post',
      },
    }),
    makeEdge({
      id: 'edge_mirewatch_saltford',
      ownerParentId: LAUNCH_IDS.regionAshfen,
      fromNodeId: LAUNCH_IDS.villageMirewatch,
      toNodeId: LAUNCH_IDS.villageSaltford,
      edgeType: 'FEN_TRACK',
      directionHint: 'northeast',
      travelSecondsRealtime: 1200,
      rumorLatencySeconds: 2400,
      contractJson: {
        borderFeature: 'rotten_timber_ferry_crossing',
        hazard: 'marsh_gas_sinkholes',
      },
    }),
    makeEdge({
      id: 'edge_mirewatch_ossuary',
      ownerParentId: LAUNCH_IDS.countryAshveil,
      fromNodeId: LAUNCH_IDS.villageMirewatch,
      toNodeId: LAUNCH_IDS.hexSunkenOssuary,
      edgeType: 'WASTE_TRAIL',
      directionHint: 'east',
      travelSecondsRealtime: 2700,
      rumorLatencySeconds: 7200,
      contractJson: {
        borderFeature: 'bone_cairn_boundary',
        hazard: 'mana_storm_squalls',
      },
    }),
    makeEdge({
      id: 'edge_cinderport_ironkeep',
      ownerParentId: LAUNCH_IDS.countryAshveil,
      fromNodeId: LAUNCH_IDS.hubCinderport,
      toNodeId: LAUNCH_IDS.hubIronkeep,
      edgeType: 'TRADE_HIGHWAY',
      directionHint: 'northwest',
      travelSecondsRealtime: 2400,
      rumorLatencySeconds: 3600,
      contractJson: {
        borderFeature: 'black_iron_caravan_road',
        hazard: 'heavy_tithe_checkpoints',
      },
    }),
    makeEdge({
      id: 'edge_taproom_cellar',
      ownerParentId: LAUNCH_IDS.poiSootAndBone,
      fromNodeId: LAUNCH_IDS.roomTaproom,
      toNodeId: LAUNCH_IDS.roomCellar,
      edgeType: 'CELLAR_HATCH',
      directionHint: 'down',
      travelSecondsRealtime: 3,
      rumorLatencySeconds: 5,
      contractJson: {
        doorMaterial: 'ironbound_oak_hatch',
        lockedByDefault: false,
      },
    }),
    makeEdge({
      id: 'edge_mirewatch_kiln',
      ownerParentId: LAUNCH_IDS.villageMirewatch,
      fromNodeId: LAUNCH_IDS.poiSootAndBone,
      toNodeId: LAUNCH_IDS.poiRustedKiln,
      edgeType: 'MUD_LANE',
      directionHint: 'north',
      travelSecondsRealtime: 20,
      rumorLatencySeconds: 60,
      contractJson: {
        borderFeature: 'ash_rutted_cart_track',
      },
    }),
  ];

  const factions: Faction[] = [
    FactionSchema.parse({
      id: LAUNCH_IDS.factionBloodTithe,
      name: 'The Blood-Tithe Council',
      isPlayerFounded: false,
      leaderPlayerId: null,
      leaderNpcId: null,
      ideologyJson: { ethos: 'mercantile_authoritarian', priorities: ['tax_extraction', 'port_order'] },
      treasuryResourcesJson: { copper: 450000, timber: 1200, stone: 1500, iron: 900 },
      influenceScore: 680,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    FactionSchema.parse({
      id: LAUNCH_IDS.factionGutteredLamp,
      name: 'Church of the Guttered Lamp',
      isPlayerFounded: false,
      leaderPlayerId: null,
      leaderNpcId: null,
      ideologyJson: { ethos: 'zealous_wardens', priorities: ['contain_mana_blight', 'frontier_tithes'] },
      treasuryResourcesJson: { copper: 210000, timber: 700, stone: 800, iron: 450 },
      influenceScore: 510,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    FactionSchema.parse({
      id: LAUNCH_IDS.factionBlackIron,
      name: 'Black-Iron Smelters Guild',
      isPlayerFounded: false,
      leaderPlayerId: null,
      leaderNpcId: null,
      ideologyJson: { ethos: 'industrial_pragmatism', priorities: ['ore_monopoly', 'anti_magic_forging'] },
      treasuryResourcesJson: { copper: 320000, timber: 600, stone: 2100, iron: 3400 },
      influenceScore: 590,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    FactionSchema.parse({
      id: LAUNCH_IDS.factionAshCrows,
      name: 'The Ash-Crows Syndicate',
      isPlayerFounded: false,
      leaderPlayerId: null,
      leaderNpcId: null,
      ideologyJson: { ethos: 'smuggler_insurgency', priorities: ['subvert_taxes', 'black_market_relics'] },
      treasuryResourcesJson: { copper: 95000, timber: 250, stone: 120, iron: 300 },
      influenceScore: 310,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  ];

  const territories: FactionTerritory[] = [
    FactionTerritorySchema.parse({
      id: 'terr_cinderport',
      factionId: LAUNCH_IDS.factionBloodTithe,
      nodeId: LAUNCH_IDS.hubCinderport,
      controlStrength: 920,
      garrisonStrength: 850,
      contestState: 'STABLE',
      taxRateBps: 800,
      contestedByFactionId: null,
      siegeWindowStartAt: null,
      siegeWindowEndAt: null,
      updatedAt: nowIso,
    }),
    FactionTerritorySchema.parse({
      id: 'terr_ironkeep',
      factionId: LAUNCH_IDS.factionBlackIron,
      nodeId: LAUNCH_IDS.hubIronkeep,
      controlStrength: 880,
      garrisonStrength: 700,
      contestState: 'STABLE',
      taxRateBps: 650,
      contestedByFactionId: null,
      siegeWindowStartAt: null,
      siegeWindowEndAt: null,
      updatedAt: nowIso,
    }),
    FactionTerritorySchema.parse({
      id: 'terr_mirewatch',
      factionId: LAUNCH_IDS.factionGutteredLamp,
      nodeId: LAUNCH_IDS.villageMirewatch,
      controlStrength: 460,
      garrisonStrength: 120,
      contestState: 'CONTESTED',
      taxRateBps: 1100,
      contestedByFactionId: LAUNCH_IDS.factionAshCrows,
      siegeWindowStartAt: null,
      siegeWindowEndAt: null,
      updatedAt: nowIso,
    }),
    FactionTerritorySchema.parse({
      id: 'terr_saltford',
      factionId: LAUNCH_IDS.factionAshCrows,
      nodeId: LAUNCH_IDS.villageSaltford,
      controlStrength: 380,
      garrisonStrength: 60,
      contestState: 'STABLE',
      taxRateBps: 400,
      contestedByFactionId: null,
      siegeWindowStartAt: null,
      siegeWindowEndAt: null,
      updatedAt: nowIso,
    }),
  ];

  const facts: CanonicalFact[] = [
    CanonicalFactSchema.parse({
      id: 'fact_ashveil_tax_unrest',
      scopeNodeId: LAUNCH_IDS.countryAshveil,
      factKey: 'country_political_tension',
      factStatement:
        'The Blood-Tithe Council raised frontier grain and peat levies after two convoy barges vanished in Ashfen.',
      salience: 85,
      isPublicKnowledge: true,
      sourceEventId: null,
      validFrom: nowIso,
      validTo: null,
      createdAt: nowIso,
    }),
    CanonicalFactSchema.parse({
      id: 'fact_mirewatch_status',
      scopeNodeId: LAUNCH_IDS.villageMirewatch,
      factKey: 'settlement_status',
      factStatement:
        'Mirewatch stands intact under the Church of the Guttered Lamp, though Ash-Crow smugglers undermine its nightly watch.',
      salience: 80,
      isPublicKnowledge: true,
      sourceEventId: null,
      validFrom: nowIso,
      validTo: null,
      createdAt: nowIso,
    }),
    CanonicalFactSchema.parse({
      id: 'fact_bleakspire_warning',
      scopeNodeId: LAUNCH_IDS.regionBleakspire,
      factKey: 'mana_hazard_warning',
      factStatement:
        'Mana density in the Bleakspire Wastes crushes unconditioned channels and warps unburied dead.',
      salience: 90,
      isPublicKnowledge: true,
      sourceEventId: null,
      validFrom: nowIso,
      validTo: null,
      createdAt: nowIso,
    }),
  ];

  const npcs: NpcRecord[] = [
    NpcRecordSchema.parse({
      id: LAUNCH_IDS.npcInnkeeperVorn,
      homeNodeId: LAUNCH_IDS.roomTaproom,
      currentNodeId: LAUNCH_IDS.roomTaproom,
      factionId: LAUNCH_IDS.factionGutteredLamp,
      npcLod: 'STUB',
      name: 'Vorn Halvek',
      roleTitle: 'Innkeeper of the Soot & Bone',
      personaJson: {
        stubTags: ['cynical', 'ex-sapper', 'owes_lamp_tithe'],
        knowledgeScopeNodeIds: [
          LAUNCH_IDS.roomTaproom,
          LAUNCH_IDS.villageMirewatch,
          LAUNCH_IDS.regionAshfen,
        ],
      },
      capabilitiesJson: ['pour_ale', 'broker_rumors', 'bar_doors'],
      publicMemoryJson: [],
      isAlive: true,
      diedAt: null,
      deathCauseEventId: null,
      successorNpcId: null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    NpcRecordSchema.parse({
      id: LAUNCH_IDS.npcApprenticeTamsin,
      homeNodeId: LAUNCH_IDS.roomTaproom,
      currentNodeId: LAUNCH_IDS.roomTaproom,
      factionId: LAUNCH_IDS.factionGutteredLamp,
      npcLod: 'STUB',
      name: 'Tamsin',
      roleTitle: 'Apprentice Tapster',
      personaJson: {
        stubTags: ['watchful', 'apprentice_of:npc_vorn_innkeeper', 'quiet_ambition'],
        apprenticeOfNpcId: LAUNCH_IDS.npcInnkeeperVorn,
        knowledgeScopeNodeIds: [LAUNCH_IDS.roomTaproom, LAUNCH_IDS.villageMirewatch],
      },
      capabilitiesJson: ['tend_hearth', 'listen_at_doors'],
      publicMemoryJson: [],
      isAlive: true,
      diedAt: null,
      deathCauseEventId: null,
      successorNpcId: null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    NpcRecordSchema.parse({
      id: LAUNCH_IDS.npcBrokerMirella,
      homeNodeId: LAUNCH_IDS.roomContractHall,
      currentNodeId: LAUNCH_IDS.roomContractHall,
      factionId: LAUNCH_IDS.factionBloodTithe,
      npcLod: 'ACTOR',
      name: 'Mirella Vane',
      roleTitle: 'Senior Writ-Broker',
      personaJson: {
        speechRegister: 'Crisp, ledger-dry, amused by desperation',
        traitVector: { courage: 0.2, greed: 0.75, loyalty: 0.4, paranoia: 0.65, cruelty: 0.5 },
        coreGoals: ['Expand Blood-Tithe debt leverage over Mirewatch', 'Uncover Ash-Crow informants'],
        hiddenSecrets: [
          {
            secretId: 'sec_mirella_bribe',
            content: 'Skims three percent off frontier bounty payouts into an Ironkeep vault.',
            revealTrustThreshold: 55,
          },
        ],
        knowledgeScopeNodeIds: [
          LAUNCH_IDS.roomContractHall,
          LAUNCH_IDS.hubCinderport,
          LAUNCH_IDS.regionCinderBasin,
          LAUNCH_IDS.countryAshveil,
        ],
        capabilityCeiling: {
          combatTier: 1,
          maxWealthCopper: 4500,
          permittedItemTags: ['signet_ring', 'concealed_stiletto', 'debt_writs'],
        },
        scheduleTemplate: [
          { hourStart: 6, hourEnd: 20, nodeId: LAUNCH_IDS.roomContractHall, activityTag: 'brokering_writs' },
          { hourStart: 20, hourEnd: 6, nodeId: LAUNCH_IDS.districtSlaughterRow, activityTag: 'guarded_quarters' },
        ],
      },
      capabilitiesJson: ['issue_faction_contracts', 'summon_hub_guards'],
      publicMemoryJson: [],
      isAlive: true,
      diedAt: null,
      deathCauseEventId: null,
      successorNpcId: null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  ];

  for (const node of nodes) {
    await repos.worldRepo.upsertNode(node);
  }
  for (const edge of edges) {
    await repos.worldRepo.upsertEdge(edge);
  }
  for (const faction of factions) {
    await repos.factionRepo.upsertFaction(faction);
  }
  for (const territory of territories) {
    await repos.factionRepo.upsertTerritory(territory);
  }
  for (const fact of facts) {
    await repos.worldRepo.appendCanonicalFact(fact);
  }
  for (const npc of npcs) {
    await repos.npcRepo.upsertNpc(npc);
  }

  return { nodes, edges, factions, territories, facts, npcs };
}
