import { describe, expect, it } from 'vitest';
import {
  BladesEffectSchema,
  BladesPositionSchema,
  CANONICAL_STATE_DIFF_OPS,
  ContestStateSchema,
  DEPTH_TO_LOD_LEVEL,
  LANE_B_ALLOWED_OPS,
  LOD_LEVEL_TO_DEPTH,
  LodLevelSchema,
  LodStateSchema,
  MutabilityZoneSchema,
  NpcLodTierSchema,
  PlayerChronicleEntrySchema,
  PlayerHiddenPhysicsSchema,
  PrecedentStatusSchema,
  StateDiffOpSchema,
  StateDiffPatchSchema,
  UniqueStateSchema,
  VerdictLaneSchema,
  WorldNodeSchema,
  WorldUniqueRecordSchema,
  classifyManaDensityBand,
  type StateDiffOp,
} from '../src/index.js';

const NOW_ISO = '2026-12-07T15:00:00.000Z';

describe('@pjow/shared-contracts — Canonical Enums', () => {
  it('validates all canonical enum schemas and rejects unknown values', () => {
    expect(MutabilityZoneSchema.options).toEqual([
      'CORE_HUB',
      'CIVILIZED_FRONTIER',
      'LAWLESS_WILDERNESS',
    ]);
    expect(MutabilityZoneSchema.safeParse('CORE_SANCTUARY').success).toBe(false);

    expect(VerdictLaneSchema.options).toEqual([
      'LANE_A_DETERMINISTIC',
      'LANE_B_SOCIAL',
      'LANE_C_NEURO_SYMBOLIC',
    ]);

    expect(UniqueStateSchema.options).toEqual([
      'FORGING_SANDBOX',
      'UNMANIFESTED_POOL',
      'MANIFESTED_WORLD',
      'ATTUNED',
      'DORMANT_GRACE',
      'RECLAIMED_SEEDING',
    ]);

    expect(PrecedentStatusSchema.options).toEqual([
      'PROPOSED',
      'VERIFIED_CONSERVATION',
      'FROZEN_CANON',
      'REJECTED_ARCHIVE',
      'REVOKED',
    ]);
    expect(PrecedentStatusSchema.safeParse('DEPRECATED').success).toBe(false);

    expect(LodLevelSchema.options).toEqual(['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6']);
    expect(LodStateSchema.options).toEqual(['UNSEEDED', 'STUBBED', 'MATERIALIZED', 'HIBERNATED']);
    expect(NpcLodTierSchema.options).toEqual(['CROWD', 'STUB', 'ACTOR']);
    expect(ContestStateSchema.options).toEqual([
      'STABLE',
      'CONTESTED',
      'SIEGE_WARNING',
      'UNDER_SIEGE',
      'FALLEN',
    ]);
    expect(BladesPositionSchema.options).toEqual(['CONTROLLED', 'RISKY', 'DESPERATE']);
    expect(BladesEffectSchema.options).toEqual(['ZERO', 'LIMITED', 'STANDARD', 'GREAT']);
  });

  it('maps LOD levels and numeric depths bijectively', () => {
    for (const level of LodLevelSchema.options) {
      const depth = LOD_LEVEL_TO_DEPTH[level];
      expect(DEPTH_TO_LOD_LEVEL[depth]).toBe(level);
    }
  });
});

describe('@pjow/shared-contracts — Hidden Physics Scale', () => {
  it('classifies ambient_mana_density into canonical bands', () => {
    expect(classifyManaDensityBand(0.5)).toBe('ARID');
    expect(classifyManaDensityBand(4.99)).toBe('ARID');
    expect(classifyManaDensityBand(5.0)).toBe('NORMAL');
    expect(classifyManaDensityBand(10.0)).toBe('NORMAL');
    expect(classifyManaDensityBand(20.0)).toBe('NORMAL');
    expect(classifyManaDensityBand(20.01)).toBe('DENSE');
    expect(classifyManaDensityBand(60.0)).toBe('DENSE');
    expect(classifyManaDensityBand(60.01)).toBe('SATURATED');
    expect(classifyManaDensityBand(200.0)).toBe('SATURATED');
  });

  it('validates PlayerHiddenPhysics bounds and rejects out-of-range / overload violations', () => {
    const valid = PlayerHiddenPhysicsSchema.parse({
      playerId: 'p-1',
      coreDensity: 35.0,
      manaReserve: 120,
      manaMax: 100, // <= 125 allowed overload
      channelTolerance: 18.0,
      bodyIntegrity: 95.0,
      toxicityLoad: 12.5,
      activeWounds: [
        {
          bodyPart: 'left_ankle',
          severity: 'MODERATE',
          bleeding: true,
          description: 'Scorched meridian line along tendon',
        },
      ],
      tags: ['mana_burn_ankle'],
    });
    expect(valid.coreDensity).toBe(35.0);
    expect(valid.version).toBe(1);

    // Reject overload > 1.25x manaMax
    expect(
      PlayerHiddenPhysicsSchema.safeParse({
        playerId: 'p-1',
        manaReserve: 126,
        manaMax: 100,
      }).success,
    ).toBe(false);

    // Reject coreDensity out of [1.0, 500.0]
    expect(
      PlayerHiddenPhysicsSchema.safeParse({ playerId: 'p-1', coreDensity: 0.5 }).success,
    ).toBe(false);
    expect(
      PlayerHiddenPhysicsSchema.safeParse({ playerId: 'p-1', coreDensity: 501 }).success,
    ).toBe(false);

    // Reject bodyIntegrity / toxicityLoad out of [0, 100]
    expect(
      PlayerHiddenPhysicsSchema.safeParse({ playerId: 'p-1', bodyIntegrity: -1 }).success,
    ).toBe(false);
    expect(
      PlayerHiddenPhysicsSchema.safeParse({ playerId: 'p-1', toxicityLoad: 101 }).success,
    ).toBe(false);
  });
});

describe('@pjow/shared-contracts — 18 Canonical StateDiffOp Opcodes', () => {
  const all18Ops: StateDiffOp[] = [
    { op: 'MODIFY_BODY_INTEGRITY', targetId: 'p-1', delta: -18 },
    { op: 'MODIFY_MANA_RESERVE', actorId: 'p-1', delta: -42, deltaHeat: 14 },
    { op: 'MODIFY_STAMINA', actorId: 'p-1', delta: -15 },
    { op: 'MODIFY_TOXICITY', targetId: 'p-1', delta: 20, venomTag: 'nightshade' },
    { op: 'APPLY_STATUS', targetId: 'p-1', statusTag: 'mana_burn', durationSec: 300 },
    { op: 'REMOVE_STATUS', targetId: 'p-1', statusTag: 'hidden' },
    { op: 'CONSUME_ITEM', actorId: 'p-1', itemId: 'oil_flask', quantity: 1 },
    { op: 'TRANSFER_STANDARD_ITEM', fromEntityId: 'p-1', toEntityId: 'p-2', itemId: 'dagger', quantity: 1 },
    { op: 'DAMAGE_PROP', roomId: 'room-1', propId: 'oak_table', severity: 'BROKEN' },
    { op: 'SET_PROP_TAG', roomId: 'room-1', propId: 'oak_table', addTags: ['charred'] },
    { op: 'SET_ROOM_AMBIENT_FLAG', roomId: 'room-1', flag: 'on_fire', value: true },
    { op: 'SPAWN_EPHEMERAL_PROP', roomId: 'room-1', name: 'burning_oil_pool', tags: ['fire'], ttlSec: 120 },
    { op: 'MOVE_ENTITY_LOCAL', entityId: 'p-1', fromRoomId: 'room-1', toRoomId: 'room-2' },
    {
      op: 'MODIFY_NPC_RELATION',
      npcId: 'npc-1',
      playerId: 'p-1',
      trustDelta: -3,
      respectDelta: 2,
      privateMemory: { summary: 'Used reckless mana-jet indoors', salience: 7 },
    },
    { op: 'KILL_NPC', npcId: 'npc-2', killerEntityId: 'p-1', causeSummary: 'Assassinated in alley' },
    {
      op: 'PROPOSE_PLAYER_NODE',
      parentNodeId: 'village-1',
      founderPlayerId: 'p-1',
      factionId: 'fac-1',
      proposalKind: 'STRONGHOLD',
      nodeSpecJson: { name: 'Ashen Watchtower' },
    },
    {
      op: 'CLAIM_MANIFESTED_UNIQUE',
      uniqueId: 'uniq-1',
      roomId: 'room-1',
      actorId: 'p-1',
      expectedVersion: 1,
    },
    {
      op: 'EMIT_WORLD_EVENT',
      roomId: 'room-1',
      eventType: 'STRUCTURE_DAMAGED',
      severity: 4,
      summaryProse: 'Taproom ignited during frontier clash.',
      payload: { propId: 'oak_table' },
    },
  ];

  it('parses all 18 canonical opcodes and matches CANONICAL_STATE_DIFF_OPS exactly', () => {
    expect(CANONICAL_STATE_DIFF_OPS).toHaveLength(18);
    expect(LANE_B_ALLOWED_OPS).toEqual(['MODIFY_NPC_RELATION']);

    const seenOps = new Set<string>();
    for (const op of all18Ops) {
      const parsed = StateDiffOpSchema.parse(op);
      seenOps.add(parsed.op);
    }
    expect(Array.from(seenOps)).toEqual([...CANONICAL_STATE_DIFF_OPS]);

    const patch = StateDiffPatchSchema.parse({
      patchId: 'patch-1',
      roomId: 'room-1',
      expectedRoomEpoch: 3,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      ops: all18Ops,
    });
    expect(patch.ops).toHaveLength(18);
  });

  it('rejects forbidden economic minting and public NPC memory opcodes', () => {
    expect(
      StateDiffOpSchema.safeParse({ op: 'MINT_CURRENCY', playerId: 'p-1', amount: 9999 }).success,
    ).toBe(false);
    expect(
      StateDiffOpSchema.safeParse({ op: 'CREATE_PERMANENT_ITEM', playerId: 'p-1', name: 'God Sword' }).success,
    ).toBe(false);
    expect(
      StateDiffOpSchema.safeParse({ op: 'APPEND_NPC_PUBLIC_MEMORY', npcId: 'npc-1', fact: 'Poisoned' }).success,
    ).toBe(false);
  });
});

describe('@pjow/shared-contracts — Canonical Entity Invariants', () => {
  it('enforces WorldUniqueRecord owner/state, power budget, weakness, and dormancy invariants', () => {
    const validAttuned = WorldUniqueRecordSchema.parse({
      uniqueId: 'u-1',
      slug: 'vein-inverter',
      name: 'Vein-Inverter',
      exemptedAxiomCode: 'AX-02',
      state: 'ATTUNED',
      ownerPlayerId: 'p-1',
      manifestedNodeId: null,
      dslKernelJson: { trigger: 'ACTIVE_INTENT' },
      powerBudgetScore: 135,
      weaknessJson: { counterplayTags: ['silver', 'open_bleeding'] },
      loreProse: 'An iron ring etched with reversed mana channels.',
      version: 2,
      attunedAt: NOW_ISO,
      lastActiveAt: NOW_ISO,
      dormancyDays: 45,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    expect(validAttuned.state).toBe('ATTUNED');

    // Reject ATTUNED with manifestedNodeId set
    expect(
      WorldUniqueRecordSchema.safeParse({
        ...validAttuned,
        manifestedNodeId: 'room-1',
      }).success,
    ).toBe(false);

    // Reject powerBudgetScore > 150
    expect(
      WorldUniqueRecordSchema.safeParse({
        ...validAttuned,
        powerBudgetScore: 151,
      }).success,
    ).toBe(false);

    // Reject dormancyDays outside 30..60
    expect(
      WorldUniqueRecordSchema.safeParse({
        ...validAttuned,
        dormancyDays: 90,
      }).success,
    ).toBe(false);

    // Reject empty weaknessJson
    expect(
      WorldUniqueRecordSchema.safeParse({
        ...validAttuned,
        weaknessJson: {},
      }).success,
    ).toBe(false);
  });

  it('validates WorldNode ambient_mana_density and PlayerChronicleEntry non-empty invariant', () => {
    const node = WorldNodeSchema.parse({
      id: 'n-1',
      slug: 'rusty-anchor-taproom',
      name: 'Rusty Anchor Taproom',
      lodLevel: 'L6',
      path: 'w0.ashvale.ironmire.blackport.dock_ward.rusty_anchor.taproom',
      parentId: 'n-parent',
      lodState: 'MATERIALIZED',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      seedHash: 123456,
      ambientManaDensity: 10.0,
      roomEpoch: 1,
      roomSeq: 42,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    expect(node.roomSeq).toBe(42);

    expect(
      WorldNodeSchema.safeParse({ ...node, ambientManaDensity: 0.1 }).success,
    ).toBe(false);

    expect(
      PlayerChronicleEntrySchema.safeParse({
        playerId: 'p-1',
        roomId: 'n-1',
        roomSeq: 42,
        entryKind: 'ROOM_ENTRY_SNAPSHOT',
        publicNarrationId: null,
        privateProseText: null,
        createdAt: NOW_ISO,
      }).success,
    ).toBe(false);

    expect(
      PlayerChronicleEntrySchema.safeParse({
        playerId: 'p-1',
        roomId: 'n-1',
        roomSeq: 42,
        entryKind: 'ROOM_ENTRY_SNAPSHOT',
        publicNarrationId: null,
        privateProseText: 'Scorch marks cling to the oak pillar as smoke curls toward the rafters.',
        createdAt: NOW_ISO,
      }).success,
    ).toBe(true);
  });
});
