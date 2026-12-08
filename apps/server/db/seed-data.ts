import type { LodLevel, LodState, MutabilityZone, NpcLod } from '@pjow/protocol';

export interface AxiomSeed {
  axiomCode: string;
  title: string;
  priorityOrder: number;
  constitutionText: string;
  hardBoundsJson: Record<string, unknown>;
}

export interface FactionSeed {
  slug: string;
  name: string;
  ideologyJson: Record<string, unknown>;
  treasuryResourcesJson: Record<string, unknown>;
  influenceScore: number;
}

export interface WorldNodeSeed {
  slug: string;
  name: string;
  lodLevel: LodLevel;
  path: string;
  parentSlug: string | null;
  lodState: LodState;
  mutabilityZone: MutabilityZone;
  seedHash: number;
  ambientManaDensity: number;
  skeletonJson: Record<string, unknown>;
  skinJson: Record<string, unknown>;
  constraintEnvelope: Record<string, unknown>;
  ambientFlagsJson: Record<string, unknown>;
}

export interface WorldEdgeSeed {
  ownerParentSlug: string;
  fromSlug: string;
  toSlug: string;
  edgeType: string;
  directionHint: string;
  isBidirectional: boolean;
  travelSecondsRealtime: number;
  rumorLatencySeconds: number;
  contractJson: Record<string, unknown>;
}

export interface FactionTerritorySeed {
  factionName: string;
  nodeSlug: string;
  controlStrength: number;
  garrisonStrength: number;
  contestState: 'STABLE' | 'PRESSURED' | 'SIEGE_WARNING' | 'ACTIVE_SIEGE' | 'REBUILDING';
  taxRateBps: number;
  contestedByFactionName?: string;
}

export interface NpcSeed {
  slug: string;
  name: string;
  roleTitle: string;
  homeNodeSlug: string;
  currentNodeSlug: string;
  factionName: string | null;
  npcLod: NpcLod;
  personaJson: Record<string, unknown>;
  capabilitiesJson: string[];
  successorOfSlug?: string;
}

export interface CanonicalFactSeed {
  scopeNodeSlug: string;
  factKey: string;
  factStatement: string;
  salience: number;
  isPublicKnowledge: boolean;
}

/**
 * 7 Author-Defined First-Principles World Axioms (Spec 02 §2.1 & §2.2).
 */
export const WORLD_AXIOMS_SEED: readonly AxiomSeed[] = [
  {
    axiomCode: 'AX-01',
    title: 'Conservation of Energy & Momentum',
    priorityOrder: 1,
    constitutionText:
      'Every motion, thrust, heat emission, or structural fracture must draw from a verified energy source (stamina, gravitational potential, chemical reaction, or Mana). Nothing arises from nothing; recoil always acts upon the initiator.',
    hardBoundsJson: {
      efficiency_cap: 0.85,
      requires_verified_source: true,
      recoil_enforced: true,
    },
  },
  {
    axiomCode: 'AX-02',
    title: 'Mana Particle Mechanics',
    priorityOrder: 2,
    constitutionText:
      'Mana consists of physical energy particles distributed across ambient space (ambient_mana_density, 0.5-200 MP/cm^3) and biological cores (core_density, 1-500 MP/cm^3). Emission requires positive density gradient (core_density > ambient_mana_density), attenuates by inverse-square dispersion without a conduit, and inflicts exponential thermal backlash when emission rate exceeds channel_tolerance.',
    hardBoundsJson: {
      core_density_range: [1.0, 500.0],
      ambient_mana_range: [0.5, 200.0],
      nozzle_efficiency_range: [0.25, 0.4],
      overload_rupture_ratio: 0.6,
      inverse_square_dispersion: true,
    },
  },
  {
    axiomCode: 'AX-03',
    title: 'Biological Integrity & Dark Fantasy Wounds',
    priorityOrder: 3,
    constitutionText:
      'Flesh and bone obey anatomical limits: arterial bleeding, broken limbs, shock, smoke inhalation, and fatigue degrade capability immediately. Falls exceeding 12 meters onto hard surfaces cause severe or fatal trauma scaled by mass and height.',
    hardBoundsJson: {
      body_integrity_range: [0, 100],
      lethal_fall_height_m: 12,
      immediate_impairment_on_wound: true,
    },
  },
  {
    axiomCode: 'AX-04',
    title: 'Material Chemistry & Affordances',
    priorityOrder: 4,
    constitutionText:
      'Physical reactions depend strictly on verified entity affordance tags (flammable, wet, conductive, brittle, heavy, suspended, arcane_warded). Fabricated modern physics or unverified material properties (such as nuclear fission or quantum resonance) are impossible.',
    hardBoundsJson: {
      allowed_tags: [
        'flammable',
        'wet',
        'conductive',
        'brittle',
        'heavy',
        'suspended',
        'arcane_warded',
        'combustible_dust_cloud',
      ],
      forbid_modern_pseudoscience: true,
    },
  },
  {
    axiomCode: 'AX-05',
    title: 'Alchemy, Venom & Toxicity',
    priorityOrder: 5,
    constitutionText:
      'Poisons and tinctures act through specific vectors (blood, inhalation, ingestion) with onset delay, dosage scaling, and metabolic toxicity_load. No universal instant panacea exists; overdosing curative elixirs causes metabolic poisoning.',
    hardBoundsJson: {
      toxicity_range: [0, 100],
      vectors: ['BLOOD', 'INHALATION', 'INGESTION', 'CONTACT'],
      instant_panacea_allowed: false,
    },
  },
  {
    axiomCode: 'AX-06',
    title: 'Necromancy & Soul Entropy',
    priorityOrder: 6,
    constitutionText:
      'True resurrection of the dead is impossible. Necromancy manipulates corpses via mana filaments or summons fractured memory echoes, always requiring a valid corpse or blood medium, sustained mana expenditure, and 1:1 real-time biological decay.',
    hardBoundsJson: {
      perfect_resurrection_allowed: false,
      requires_corpse: true,
      realtime_decay_enforced: true,
    },
  },
  {
    axiomCode: 'AX-07',
    title: 'Economic Conservation (Anti-Ex-Nihilo)',
    priorityOrder: 7,
    constitutionText:
      'No freeform action or spell may mint legal currency, permanent precious ores, or high-tier equipment out of nothing. Conjured matter carries the conjured_ephemeral tag and dissipates after its duration expires.',
    hardBoundsJson: {
      mint_currency_allowed: false,
      create_permanent_item_allowed: false,
      conjured_tag: 'conjured_ephemeral',
    },
  },
];

/**
 * 4 Launch Factions in Valdris March (Spec 01 §1.3 & Spec 04 §2).
 */
export const LAUNCH_FACTIONS_SEED: readonly FactionSeed[] = [
  {
    slug: 'blood_tax_directorate',
    name: 'Blood-Tax Directorate',
    ideologyJson: {
      ethos: 'Iron taxation, debtor indentures, and ruthless maritime tariffs.',
      rivals: ['Silverblade Syndicate', 'Blackiron Smelters Guild'],
      laws: ['No unsanctioned smuggling in Cinderport', 'Tax defaults repaid in blood or service'],
    },
    treasuryResourcesJson: { silver_ledgers: 420, dock_garrisons: 3 },
    influenceScore: 340,
  },
  {
    slug: 'church_of_the_guttering_lantern',
    name: 'Church of the Guttering Lantern',
    ideologyJson: {
      ethos: 'Containment of soul entropy, quarantine of ash-plague, and licensing of mana conduits.',
      rivals: ['Silverblade Syndicate'],
      laws: ['Unlicensed necromancy punishable by pyre', 'Report high-density mana rifts immediately'],
    },
    treasuryResourcesJson: { consecrated_oil: 260, inquisitor_cells: 2 },
    influenceScore: 290,
  },
  {
    slug: 'blackiron_smelters_guild',
    name: 'Blackiron Smelters Guild',
    ideologyJson: {
      ethos: 'Control of bone-ash steel foundries and ore caravans from Ironhollow.',
      rivals: ['Blood-Tax Directorate'],
      laws: ['Foundry secrets remain sworn to the hammer', 'Protect ore convoys across frontier roads'],
    },
    treasuryResourcesJson: { blackiron_ingots: 580, charcoal_barges: 4 },
    influenceScore: 260,
  },
  {
    slug: 'silverblade_syndicate',
    name: 'Silverblade Syndicate',
    ideologyJson: {
      ethos: 'Shadow contracts, black-market alchemy, and political assassination in the frontier.',
      rivals: ['Blood-Tax Directorate', 'Church of the Guttering Lantern'],
      laws: ['A paid mark is never left half-finished', 'Never betray a whisper-broker'],
    },
    treasuryResourcesJson: { contraband_vials: 180, safe_houses: 5 },
    influenceScore: 215,
  },
];

/**
 * Elastic "Hub & Frontier" Launch Topology:
 * 1 World (L0) -> 1 Active Launch Country (L1) + 1 Stubbed Neighbor (L1)
 * -> 4 Regions (L2) -> 2 Core Hubs (L3) -> Districts/Frontier Villages (L4)
 * -> POIs (L5) -> Starting Rooms (L6).
 */
export const WORLD_NODES_SEED: readonly WorldNodeSeed[] = [
  // L0 World
  {
    slug: 'w_ashen',
    name: 'Ashen Continent',
    lodLevel: 'L0',
    path: 'w_ashen',
    parentSlug: null,
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 100001,
    ambientManaDensity: 12.0,
    skeletonJson: { climate: 'bleak_temperate', currency: 'copper_bits', world_tone: 'GRITTY_DARK_FANTASY_M' },
    skinJson: {
      summary: 'A rain-scoured continent scarred by the Ash Civil War and fractured ley-lines.',
    },
    constraintEnvelope: { world_tone: 'GRITTY_DARK_FANTASY_M', currency: 'copper_bits' },
    ambientFlagsJson: { era: 'post_ash_civil_war' },
  },

  // L1 Launch Country + Pop-Gated Stubbed Neighbor
  {
    slug: 'c_valdris',
    name: 'Valdris March',
    lodLevel: 'L1',
    path: 'w_ashen.c_valdris',
    parentSlug: 'w_ashen',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 110001,
    ambientManaDensity: 11.0,
    skeletonJson: { governance: 'fractured_march', currency: 'valdris_copper', launch_country: true },
    skinJson: {
      summary:
        'A decaying frontier realm where a weakened crown splits uneasy dominion among tax-lords, lantern inquisitors, blackiron smelters, and gutter syndicates.',
    },
    constraintEnvelope: {
      phoneme_style: 'harsh_northern_gothic',
      country_laws: ['Hub peace enforced by halberdier watch', 'Frontier blood-feuds judged by steel'],
    },
    ambientFlagsJson: { tax_unrest: true },
  },
  {
    slug: 'c_pale_dominion',
    name: 'Pale Dominion',
    lodLevel: 'L1',
    path: 'w_ashen.c_pale_dominion',
    parentSlug: 'w_ashen',
    lodState: 'STUBBED',
    mutabilityZone: 'LAWLESS_WILDERNESS',
    seedHash: 110002,
    ambientManaDensity: 32.0,
    skeletonJson: { population_gated: true, border_status: 'quarantined_blizzard' },
    skinJson: {
      summary: 'Northern bone-white wastes sealed behind icebound passes until an expedition reopens the border.',
    },
    constraintEnvelope: { border_closed: true },
    ambientFlagsJson: { pass_sealed: true },
  },

  // 4 L2 Regions
  {
    slug: 'r_cinder_basin',
    name: 'Cinder Basin',
    lodLevel: 'L2',
    path: 'w_ashen.c_valdris.r_cinder_basin',
    parentSlug: 'c_valdris',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 120001,
    ambientManaDensity: 10.5,
    skeletonJson: { biome: 'soot_estuary', security_index: 88, prosperity_index: 72 },
    skinJson: {
      summary: 'A fog-choked tidal basin ringed by basalt seawalls, coal-barges, and fortified hub cities.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB', ambient_mana_band: 'NORMAL' },
    ambientFlagsJson: { sea_fog: true },
  },
  {
    slug: 'r_miremarch',
    name: 'Miremarch',
    lodLevel: 'L2',
    path: 'w_ashen.c_valdris.r_miremarch',
    parentSlug: 'c_valdris',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 120002,
    ambientManaDensity: 24.0,
    skeletonJson: { biome: 'peat_fen', security_index: 42, prosperity_index: 45 },
    skinJson: {
      summary: 'Drowned causeways and sinking watchtowers thick with peat smoke and restless mana static.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'DENSE' },
    ambientFlagsJson: { stagnant_miasma: true },
  },
  {
    slug: 'r_ironhollow',
    name: 'Ironhollow',
    lodLevel: 'L2',
    path: 'w_ashen.c_valdris.r_ironhollow',
    parentSlug: 'c_valdris',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 120003,
    ambientManaDensity: 4.0,
    skeletonJson: { biome: 'cold_iron_hills', security_index: 48, prosperity_index: 54 },
    skinJson: {
      summary: 'Cold-iron ridges that leach ambient mana dry, dotted with slag-heaps and restless mining villages.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'ARID' },
    ambientFlagsJson: { iron_mana_drain: true, tax_dispute: true },
  },
  {
    slug: 'r_bleakspire',
    name: 'Bleakspire Wastes',
    lodLevel: 'L2',
    path: 'w_ashen.c_valdris.r_bleakspire',
    parentSlug: 'c_valdris',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'LAWLESS_WILDERNESS',
    seedHash: 120004,
    ambientManaDensity: 68.0,
    skeletonJson: { biome: 'shattered_ley_crags', security_index: 5, prosperity_index: 12 },
    skinJson: {
      summary: 'Shattered glass-stone crags humming with saturated mana storms, ancient vaults, and lawless scavengers.',
    },
    constraintEnvelope: { mutability_zone: 'LAWLESS_WILDERNESS', ambient_mana_band: 'SATURATED' },
    ambientFlagsJson: { mana_static_storm: true },
  },

  // 2 L3 Core Hubs
  {
    slug: 't_cinderport',
    name: 'Cinderport',
    lodLevel: 'L3',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport',
    parentSlug: 'r_cinder_basin',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 130001,
    ambientManaDensity: 10.0,
    skeletonJson: { hub_role: 'maritime_trade_hub', guard_tier: 'ELITE_HALBERDIERS', poi_slot_budget: 18 },
    skinJson: {
      summary: 'Black-basalt harbor where smugglers, mercenaries, and tax bailiffs trade rumors under sputtering oil lamps.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB', no_unconsented_pvp: true },
    ambientFlagsJson: { harbor_rain: true },
  },
  {
    slug: 't_ashveil',
    name: 'Ashveil Citadel',
    lodLevel: 'L3',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_ashveil',
    parentSlug: 'r_cinder_basin',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 130002,
    ambientManaDensity: 11.5,
    skeletonJson: { hub_role: 'cathedral_and_ledger_seat', guard_tier: 'LANTERN_WARDENS', poi_slot_budget: 16 },
    skinJson: {
      summary: 'Stepped soot-stained citadel crowned by iron braziers, debtor courts, and quarantine bells.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB', no_unconsented_pvp: true },
    ambientFlagsJson: { curfew_bells: true },
  },

  // L4 Districts & Frontier Villages
  {
    slug: 'd_mist_docks',
    name: 'Mist-Shrouded Docks',
    lodLevel: 'L4',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport.d_mist_docks',
    parentSlug: 't_cinderport',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 140001,
    ambientManaDensity: 9.5,
    skeletonJson: { district_type: 'waterfront_slum', poi_slot_budget: 6 },
    skinJson: {
      summary: 'Slick timber piers, salt-rotted warehouses, and low taverns clinging to the seawall.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB' },
    ambientFlagsJson: { wet_cobbles: true, heavy_mist: true },
  },
  {
    slug: 'v_red_ash',
    name: 'Red Ash Village',
    lodLevel: 'L4',
    path: 'w_ashen.c_valdris.r_ironhollow.v_red_ash',
    parentSlug: 'r_ironhollow',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 140002,
    ambientManaDensity: 4.0,
    skeletonJson: { settlement_type: 'frontier_ore_village', poi_slot_budget: 5, structural_integrity: 84 },
    skinJson: {
      summary: 'A timber-and-slag mining village choked by red foundry dust where the last tax-collector vanished.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'ARID' },
    ambientFlagsJson: { tax_collector_missing: true },
  },
  {
    slug: 'v_mirewatch',
    name: 'Mirewatch',
    lodLevel: 'L4',
    path: 'w_ashen.c_valdris.r_miremarch.v_mirewatch',
    parentSlug: 'r_miremarch',
    lodState: 'STUBBED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 140003,
    ambientManaDensity: 26.0,
    skeletonJson: { settlement_type: 'stilted_frontier_outpost', poi_slot_budget: 5, structural_integrity: 76 },
    skinJson: {
      summary: 'A stilted fen-village guarding the drowned toll-bridge into the Bleakspire frontier.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'DENSE' },
    ambientFlagsJson: { contested_toll_bridge: true },
  },

  // L5 POIs
  {
    slug: 'p_rusted_blade',
    name: 'The Rusted Blade & Pier',
    lodLevel: 'L5',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport.d_mist_docks.p_rusted_blade',
    parentSlug: 'd_mist_docks',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 150001,
    ambientManaDensity: 9.5,
    skeletonJson: { poi_kind: 'harbor_tavern_and_ledger_hall', props: ['wet_notice_board', 'leaking_violet_crate'] },
    skinJson: {
      summary: 'A salt-blackened tavern wedged between the smuggler landing and the Ashveil ledger house.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB' },
    ambientFlagsJson: { rain_squall: true },
  },
  {
    slug: 'p_dry_bone_tavern',
    name: 'Dry Bone Tavern',
    lodLevel: 'L5',
    path: 'w_ashen.c_valdris.r_ironhollow.v_red_ash.p_dry_bone_tavern',
    parentSlug: 'v_red_ash',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 150002,
    ambientManaDensity: 4.0,
    skeletonJson: { poi_kind: 'frontier_tavern', props: ['oil_lantern', 'dry_rotten_wood_stairs', 'mezzanine_4m'] },
    skinJson: {
      summary: 'A crooked timber taproom smelling of sour ale, dry rot, and coal smoke at the heart of Red Ash.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'ARID' },
    ambientFlagsJson: { dry_rotten_wood: true },
  },

  // L6 Starting Rooms
  {
    slug: 'rm_pier_landing',
    name: "Smuggler's Pier Landing",
    lodLevel: 'L6',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport.d_mist_docks.p_rusted_blade.rm_pier_landing',
    parentSlug: 'p_rusted_blade',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 160001,
    ambientManaDensity: 9.5,
    skeletonJson: {
      sub_locales: ['pier_edge', 'crate_stack', 'tavern_doorway'],
      props: ['leaking_violet_crate', 'soaked_bounty_notice', 'guttering_torch'],
    },
    skinJson: {
      sensory_baseline:
        'Cold rain lashes the rotting pier pilings as black fog coils off the harbor. A sputtering torch throws jagged light over a cracked crate leaking pale violet fluid that reeks of sulfur, a rain-soaked bounty bill nailed to the stone pilaster, and the shadowed doorway of The Rusted Blade.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB' },
    ambientFlagsJson: { rain_slick: true, sulfur_fumes: true },
  },
  {
    slug: 'rm_taproom',
    name: 'The Rusted Blade Taproom',
    lodLevel: 'L6',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport.d_mist_docks.p_rusted_blade.rm_taproom',
    parentSlug: 'p_rusted_blade',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 160002,
    ambientManaDensity: 10.0,
    skeletonJson: {
      sub_locales: ['bar_counter', 'hearth_corner', 'dark_corner', 'center_hall'],
      props: ['iron_hearth', 'tallow_candles', 'oak_tables'],
    },
    skinJson: {
      sensory_baseline:
        'Low oak rafters trap peat smoke and cheap spirits. Dockhands mutter near the scarred bar counter while hooded brokers keep to the shadowed hearth corner.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB' },
    ambientFlagsJson: { smoky_hearth: true },
  },
  {
    slug: 'rm_guild_hall',
    name: 'Ashveil Ledger Guildhall',
    lodLevel: 'L6',
    path: 'w_ashen.c_valdris.r_cinder_basin.t_cinderport.d_mist_docks.p_rusted_blade.rm_guild_hall',
    parentSlug: 'p_rusted_blade',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CORE_HUB',
    seedHash: 160003,
    ambientManaDensity: 10.5,
    skeletonJson: {
      sub_locales: ['center_hall', 'hearth_corner', 'dark_corner', 'bar_counter'],
      props: ['oaken_ledger_table', 'wax_seal_brazier', 'ironbound_charter_chest'],
    },
    skinJson: {
      sensory_baseline:
        'Tall narrow windows overlook the rain-streaked harbor. Iron candelabras cast steady amber light across heavy oak tables stacked with sealed debt writs and frontier survey maps.',
    },
    constraintEnvelope: { mutability_zone: 'CORE_HUB' },
    ambientFlagsJson: { quiet_echo: true },
  },
  {
    slug: 'rm_dry_bone_main_hall',
    name: 'Dry Bone Main Hall',
    lodLevel: 'L6',
    path: 'w_ashen.c_valdris.r_ironhollow.v_red_ash.p_dry_bone_tavern.rm_dry_bone_main_hall',
    parentSlug: 'p_dry_bone_tavern',
    lodState: 'MATERIALIZED',
    mutabilityZone: 'CIVILIZED_FRONTIER',
    seedHash: 160004,
    ambientManaDensity: 4.0,
    skeletonJson: {
      sub_locales: ['center_hall', 'staircase_foot', 'mezzanine_edge', 'bar_counter'],
      props: ['oil_lantern', 'dry_rotten_wood_staircase', 'splintered_tables'],
    },
    skinJson: {
      sensory_baseline:
        'Sour ale and iron dust hang thick in the arid air. A creaking wooden mezzanine overlooks the main hall four paces above the floorboards, lit by a single brass oil lantern near the foot of the stairs.',
    },
    constraintEnvelope: { mutability_zone: 'CIVILIZED_FRONTIER', ambient_mana_band: 'ARID' },
    ambientFlagsJson: { dry_rotten_wood: true, oil_lantern_lit: true },
  },
];

/**
 * Shared Edge Contracts connecting the Launch World (1:1 real-time travel & rumor latency).
 */
export const WORLD_EDGES_SEED: readonly WorldEdgeSeed[] = [
  {
    ownerParentSlug: 'c_valdris',
    fromSlug: 'r_cinder_basin',
    toSlug: 'r_ironhollow',
    edgeType: 'ROAD',
    directionHint: 'west_ore_road',
    isBidirectional: true,
    travelSecondsRealtime: 1800,
    rumorLatencySeconds: 900,
    contractJson: { road_condition: 'rutted_wagon_track', toll_faction: 'Blood-Tax Directorate' },
  },
  {
    ownerParentSlug: 'c_valdris',
    fromSlug: 'r_cinder_basin',
    toSlug: 'r_miremarch',
    edgeType: 'ROAD',
    directionHint: 'north_causeway',
    isBidirectional: true,
    travelSecondsRealtime: 2400,
    rumorLatencySeconds: 1200,
    contractJson: { road_condition: 'sunken_stone_causeway', hazard: 'peat_fog' },
  },
  {
    ownerParentSlug: 'c_valdris',
    fromSlug: 'r_miremarch',
    toSlug: 'r_bleakspire',
    edgeType: 'ROAD',
    directionHint: 'north_crags',
    isBidirectional: true,
    travelSecondsRealtime: 3600,
    rumorLatencySeconds: 2400,
    contractJson: { road_condition: 'collapsed_toll_bridge', hazard: 'mana_static' },
  },
  {
    ownerParentSlug: 'r_cinder_basin',
    fromSlug: 't_cinderport',
    toSlug: 't_ashveil',
    edgeType: 'ROAD',
    directionHint: 'uphill_basalt_way',
    isBidirectional: true,
    travelSecondsRealtime: 600,
    rumorLatencySeconds: 300,
    contractJson: { guard_patrol: true, paved: true },
  },
  {
    ownerParentSlug: 'p_rusted_blade',
    fromSlug: 'rm_pier_landing',
    toSlug: 'rm_taproom',
    edgeType: 'DOOR',
    directionHint: 'inside_tavern',
    isBidirectional: true,
    travelSecondsRealtime: 3,
    rumorLatencySeconds: 15,
    contractJson: { door_material: 'ironbound_oak', locked: false },
  },
  {
    ownerParentSlug: 'p_rusted_blade',
    fromSlug: 'rm_taproom',
    toSlug: 'rm_guild_hall',
    edgeType: 'DOOR',
    directionHint: 'east_archway',
    isBidirectional: true,
    travelSecondsRealtime: 4,
    rumorLatencySeconds: 20,
    contractJson: { door_material: 'carved_slate_arch', locked: false },
  },
  {
    ownerParentSlug: 'c_valdris',
    fromSlug: 'd_mist_docks',
    toSlug: 'v_red_ash',
    edgeType: 'ROAD',
    directionHint: 'west_foundry_road',
    isBidirectional: true,
    travelSecondsRealtime: 1200,
    rumorLatencySeconds: 600,
    contractJson: { caravan_route: true, hazard: 'highway_extortion' },
  },
  {
    ownerParentSlug: 'v_red_ash',
    fromSlug: 'v_red_ash',
    toSlug: 'rm_dry_bone_main_hall',
    edgeType: 'DOOR',
    directionHint: 'tavern_door',
    isBidirectional: true,
    travelSecondsRealtime: 3,
    rumorLatencySeconds: 15,
    contractJson: { door_material: 'warped_pine', locked: false },
  },
];

export const FACTION_TERRITORIES_SEED: readonly FactionTerritorySeed[] = [
  {
    factionName: 'Blood-Tax Directorate',
    nodeSlug: 't_cinderport',
    controlStrength: 820,
    garrisonStrength: 450,
    contestState: 'STABLE',
    taxRateBps: 1200,
  },
  {
    factionName: 'Church of the Guttering Lantern',
    nodeSlug: 't_ashveil',
    controlStrength: 860,
    garrisonStrength: 380,
    contestState: 'STABLE',
    taxRateBps: 800,
  },
  {
    factionName: 'Blackiron Smelters Guild',
    nodeSlug: 'v_red_ash',
    controlStrength: 510,
    garrisonStrength: 95,
    contestState: 'PRESSURED',
    taxRateBps: 650,
    contestedByFactionName: 'Blood-Tax Directorate',
  },
  {
    factionName: 'Silverblade Syndicate',
    nodeSlug: 'v_mirewatch',
    controlStrength: 420,
    garrisonStrength: 70,
    contestState: 'PRESSURED',
    taxRateBps: 1500,
    contestedByFactionName: 'Church of the Guttering Lantern',
  },
];

export const LAUNCH_NPCS_SEED: readonly NpcSeed[] = [
  {
    slug: 'npc_ferryman_vorn',
    name: 'Vorn the Eyeless Ferryman',
    roleTitle: 'Harbor Smuggler',
    homeNodeSlug: 'rm_pier_landing',
    currentNodeSlug: 'rm_pier_landing',
    factionName: null,
    npcLod: 'STUB',
    personaJson: {
      traits: ['raspy', 'fatalistic', 'bribe-minded'],
      agenda: 'Dump indebted passengers on the pier before the harbor watch sweeps.',
    },
    capabilitiesJson: ['NAVIGATION:HARBOR_FOG'],
  },
  {
    slug: 'npc_maren_silvercrow',
    name: 'Maren the Silver-Crow',
    roleTitle: 'Syndicate Cutpurse & Broker',
    homeNodeSlug: 'rm_taproom',
    currentNodeSlug: 'rm_taproom',
    factionName: 'Silverblade Syndicate',
    npcLod: 'ACTOR',
    personaJson: {
      traits: ['calculating', 'quietly cruel', 'observant'],
      agenda: 'Recruit desperate arrivals to intercept a Blood-Tax courier bound for Red Ash.',
    },
    capabilitiesJson: ['MARTIAL:DAGGER', 'STEALTH:SHADOW_STEP'],
  },
  {
    slug: 'npc_reeve_aldric',
    name: 'Tax-Reeve Aldric Vesper',
    roleTitle: 'Senior Debt Bailiff',
    homeNodeSlug: 'rm_guild_hall',
    currentNodeSlug: 'rm_guild_hall',
    factionName: 'Blood-Tax Directorate',
    npcLod: 'ACTOR',
    personaJson: {
      traits: ['austere', 'suspicious', 'implacable'],
      agenda: 'Recover the missing Red Ash tax ledger and expose Syndicate informers in Cinderport.',
    },
    capabilitiesJson: ['AUTHORITY:WRIT_OF_SEIZURE'],
  },
  {
    slug: 'npc_apprentice_toma',
    name: 'Toma the Soot-Hand',
    roleTitle: 'Forge Apprentice',
    homeNodeSlug: 'rm_dry_bone_main_hall',
    currentNodeSlug: 'rm_dry_bone_main_hall',
    factionName: 'Blackiron Smelters Guild',
    npcLod: 'STUB',
    personaJson: {
      traits: ['wary', 'loyal', 'calloused'],
      agenda: 'Learn bone-ash tempering and inherit the Red Ash forge if Master Garret falls.',
    },
    capabilitiesJson: ['CRAFT:BLACKIRON_REPAIR'],
  },
  {
    slug: 'npc_blacksmith_garret',
    name: 'Master Garret of Red Ash',
    roleTitle: 'Blackiron Master Smith',
    homeNodeSlug: 'rm_dry_bone_main_hall',
    currentNodeSlug: 'rm_dry_bone_main_hall',
    factionName: 'Blackiron Smelters Guild',
    npcLod: 'ACTOR',
    personaJson: {
      traits: ['stubborn', 'skeptical', 'guild-bound'],
      agenda: 'Defy the Blood-Tax levy hike without provoking an open garrison raid.',
    },
    capabilitiesJson: ['CRAFT:BONE_ASH_STEEL', 'MARTIAL:FORGE_HAMMER'],
    successorOfSlug: 'npc_apprentice_toma',
  },
];

export const CANONICAL_FACTS_SEED: readonly CanonicalFactSeed[] = [
  {
    scopeNodeSlug: 't_cinderport',
    factKey: 'red_ash_missing_bailiff',
    factStatement:
      'A Blood-Tax Directorate collector vanished three nights ago on the foundry road to Red Ash Village, leaving an open bounty nailed along Mist-Shrouded Docks.',
    salience: 85,
    isPublicKnowledge: true,
  },
  {
    scopeNodeSlug: 'd_mist_docks',
    factKey: 'leaking_ash_tear_crate',
    factStatement:
      'A cracked smuggler crate on the pier is leaking violet Ash-Tear sap prized by alchemists for paralytic venoms.',
    salience: 72,
    isPublicKnowledge: false,
  },
  {
    scopeNodeSlug: 'v_red_ash',
    factKey: 'ironhollow_tax_standoff',
    factStatement:
      'The Blackiron Smelters Guild refuses to pay the emergency war-levy imposed by the Blood-Tax Directorate.',
    salience: 90,
    isPublicKnowledge: true,
  },
];

export const SEED_DATA = {
  axioms: WORLD_AXIOMS_SEED,
  factions: LAUNCH_FACTIONS_SEED,
  worldNodes: WORLD_NODES_SEED,
  worldEdges: WORLD_EDGES_SEED,
  factionTerritories: FACTION_TERRITORIES_SEED,
  npcs: LAUNCH_NPCS_SEED,
  canonicalFacts: CANONICAL_FACTS_SEED,
} as const;
