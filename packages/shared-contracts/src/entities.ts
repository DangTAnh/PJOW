import { z } from 'zod';
import {
  BladesEffectSchema,
  BladesPositionSchema,
  ChronicleEntryKindSchema,
  ContestStateSchema,
  LodLevelSchema,
  LodStateSchema,
  ManaDensityBandSchema,
  MutabilityZoneSchema,
  NpcLodTierSchema,
  OutcomeTierSchema,
  PrecedentStatusSchema,
  UniqueStateSchema,
  VerdictLaneSchema,
} from './enums.js';
import {
  AmbientManaDensitySchema,
  HIDDEN_PHYSICS_BOUNDS,
} from './physics.js';
import { StateDiffOpSchema } from './state-diff.js';

/** 1. world_nodes */
export const WorldNodeSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  lodLevel: LodLevelSchema,
  path: z.string().min(1), // PostgreSQL ltree path, e.g. 'w0.ashvale.ironmire.blackport'
  parentId: z.string().min(1).nullable(),
  lodState: LodStateSchema,
  mutabilityZone: MutabilityZoneSchema,
  isInstancedTemplate: z.boolean().default(false),
  isPlayerFounded: z.boolean().default(false),
  foundedByFactionId: z.string().min(1).nullable().default(null),
  seedHash: z.number().int(),
  skeletonJson: z.record(z.unknown()).default({}),
  skinJson: z.record(z.unknown()).default({}),
  constraintEnvelope: z.record(z.unknown()).default({}),
  ambientFlagsJson: z.record(z.unknown()).default({}),
  ambientManaDensity: AmbientManaDensitySchema,
  roomEpoch: z.number().int().min(1).default(1),
  roomSeq: z.number().int().min(0).default(0),
  macroTickVersion: z.number().int().min(0).default(0),
  lastVisitedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type WorldNode = z.infer<typeof WorldNodeSchema>;

/** 2. world_edges */
export const WorldEdgeSchema = z.object({
  id: z.string().min(1),
  ownerParentId: z.string().min(1),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  edgeType: z.string().min(1),
  directionHint: z.string().nullable().default(null),
  isBidirectional: z.boolean().default(true),
  travelSecondsRealtime: z.number().int().min(0).default(5),
  rumorLatencySeconds: z.number().int().min(0).default(300),
  contractJson: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime(),
});
export type WorldEdge = z.infer<typeof WorldEdgeSchema>;

/** 3. canonical_facts (Bi-temporal) */
export const CanonicalFactSchema = z.object({
  id: z.string().min(1),
  scopeNodeId: z.string().min(1),
  factKey: z.string().min(1),
  factStatement: z.string().min(1),
  salience: z.number().int().min(1).max(100).default(50),
  isPublicKnowledge: z.boolean().default(true),
  sourceEventId: z.string().min(1).nullable().default(null),
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
});
export type CanonicalFact = z.infer<typeof CanonicalFactSchema>;

/** 4. world_events (Append-only + embedding) */
export const WorldEventSchema = z.object({
  id: z.string().min(1),
  nodeId: z.string().min(1),
  eventType: z.string().min(1),
  severity: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  actorIds: z.array(z.string().min(1)).default([]),
  witnessIds: z.array(z.string().min(1)).default([]),
  summaryProse: z.string().min(1),
  payloadJson: z.record(z.unknown()).default({}),
  embedding: z.array(z.number()).nullable().optional(),
  propagatedUpToLevel: LodLevelSchema.nullable().default(null),
  occurredAt: z.string().datetime(),
});
export type WorldEvent = z.infer<typeof WorldEventSchema>;

/** 5. npcs (3-tier lazy LOD + mortality & succession) */
export const NpcRecordSchema = z.object({
  id: z.string().min(1),
  homeNodeId: z.string().min(1),
  currentNodeId: z.string().min(1),
  factionId: z.string().min(1).nullable().default(null),
  npcLod: NpcLodTierSchema,
  name: z.string().min(1),
  roleTitle: z.string().min(1),
  personaJson: z.record(z.unknown()).default({}),
  capabilitiesJson: z.array(z.string()).default([]),
  publicMemoryJson: z.array(z.record(z.unknown())).default([]),
  isAlive: z.boolean().default(true),
  diedAt: z.string().datetime().nullable().default(null),
  deathCauseEventId: z.string().min(1).nullable().default(null),
  successorNpcId: z.string().min(1).nullable().default(null),
  version: z.number().int().min(1).default(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type NpcRecord = z.infer<typeof NpcRecordSchema>;

/** 6. npc_player_relations (Isolated per-(npc, player) memory) */
export const PrivateEpisodicMemorySchema = z.object({
  ts: z.string().datetime(),
  salience: z.number().int().min(1).max(10),
  summary: z.string().min(1),
});
export type PrivateEpisodicMemory = z.infer<typeof PrivateEpisodicMemorySchema>;

export const NpcPlayerRelationSchema = z.object({
  npcId: z.string().min(1),
  playerId: z.string().min(1),
  trustScore: z.number().int().min(-100).max(100).default(0),
  fearScore: z.number().int().min(0).max(100).default(0),
  respectScore: z.number().int().min(-100).max(100).default(0),
  privateMemoriesJson: z.array(PrivateEpisodicMemorySchema).default([]),
  lastInteractionAt: z.string().datetime(),
});
export type NpcPlayerRelation = z.infer<typeof NpcPlayerRelationSchema>;

/** 7. factions */
export const FactionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  isPlayerFounded: z.boolean().default(false),
  leaderPlayerId: z.string().min(1).nullable().default(null),
  leaderNpcId: z.string().min(1).nullable().default(null),
  ideologyJson: z.record(z.unknown()).default({}),
  treasuryResourcesJson: z.record(z.unknown()).default({}),
  influenceScore: z.number().int().min(0).default(100),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Faction = z.infer<typeof FactionSchema>;

/** 8. faction_territories */
export const FactionTerritorySchema = z.object({
  id: z.string().min(1),
  factionId: z.string().min(1),
  nodeId: z.string().min(1),
  controlStrength: z.number().int().min(0).max(1000).default(100),
  garrisonStrength: z.number().int().min(0).default(100),
  contestState: ContestStateSchema.default('STABLE'),
  taxRateBps: z.number().int().min(0).max(5000).default(500),
  contestedByFactionId: z.string().min(1).nullable().default(null),
  siegeWindowStartAt: z.string().datetime().nullable().default(null),
  siegeWindowEndAt: z.string().datetime().nullable().default(null),
  updatedAt: z.string().datetime(),
});
export type FactionTerritory = z.infer<typeof FactionTerritorySchema>;

/** 9. players */
export const InventoryItemSchema = z.object({
  itemId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  tags: z.array(z.string()).default([]),
});
export type InventoryItem = z.infer<typeof InventoryItemSchema>;

export const PlayerRecordSchema = z.object({
  id: z.string().min(1),
  handle: z.string().min(1),
  characterName: z.string().min(1),
  authSubjectId: z.string().min(1),
  currentNodeId: z.string().min(1),
  joinedRoomSeq: z.number().int().min(0).default(0),
  subLocaleTag: z.string().min(1).nullable().default(null),
  factionId: z.string().min(1).nullable().default(null),
  originHook: z.string().min(1),
  pvpOptIn: z.boolean().default(false),
  isAlive: z.boolean().default(true),
  shadowShardId: z.string().min(1).nullable().default(null),
  tierPlan: z.string().min(1).default('ALPHA_INVITE'),
  monthlyLlmCentsUsed: z.number().int().min(0).default(0),
  currencyCopper: z.number().int().min(0).default(0),
  inventoryJson: z.array(InventoryItemSchema).default([]),
  capabilitiesJson: z.array(z.string()).default([]),
  lastLoginAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type PlayerRecord = z.infer<typeof PlayerRecordSchema>;

/** 10. world_axioms */
export const WorldAxiomSchema = z.object({
  id: z.string().min(1),
  axiomCode: z.string().min(1), // e.g. 'AX-01'..'AX-07'
  title: z.string().min(1),
  version: z.number().int().min(1).default(1),
  priorityOrder: z.number().int().default(10),
  isActive: z.boolean().default(true),
  constitutionText: z.string().min(1),
  hardBoundsJson: z.record(z.unknown()).default({}),
  updatedAt: z.string().datetime(),
});
export type WorldAxiom = z.infer<typeof WorldAxiomSchema>;

/** 11. precedent_registry */
export const PrecedentRecordSchema = z.object({
  id: z.string().min(1),
  precedentCode: z.string().min(1),
  title: z.string().min(1),
  status: PrecedentStatusSchema,
  axiomCodes: z.array(z.string().min(1)).min(1),
  phenomenonDescription: z.string().min(1),
  conservationFormula: z.record(z.unknown()),
  compiledFastPathJson: z.record(z.unknown()).nullable().default(null),
  discovererPlayerId: z.string().min(1).nullable().default(null),
  discoveredAtNodeId: z.string().min(1).nullable().default(null),
  embedding: z.array(z.number()).optional(),
  hitCount: z.number().int().min(0).default(0),
  createdAt: z.string().datetime(),
  frozenAt: z.string().datetime().nullable().default(null),
});
export type PrecedentRecord = z.infer<typeof PrecedentRecordSchema>;

/** 12. world_uniques (ACID 1-of-1 registry) */
export const WorldUniqueRecordSchema = z
  .object({
    uniqueId: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    exemptedAxiomCode: z.string().min(1),
    state: UniqueStateSchema,
    ownerPlayerId: z.string().min(1).nullable().default(null),
    manifestedNodeId: z.string().min(1).nullable().default(null),
    dslKernelJson: z.record(z.unknown()),
    powerBudgetScore: z
      .number()
      .int()
      .min(HIDDEN_PHYSICS_BOUNDS.uniquePowerBudget.absoluteMin)
      .max(HIDDEN_PHYSICS_BOUNDS.uniquePowerBudget.absoluteMax),
    weaknessJson: z.record(z.unknown()).refine(
      (w) => Object.keys(w).length > 0,
      'mandatory counterplay weaknessJson must be a non-empty object',
    ),
    loreProse: z.string().min(1),
    version: z.number().int().min(1).default(1),
    attunedAt: z.string().datetime().nullable().default(null),
    lastActiveAt: z.string().datetime(),
    dormancyDays: z
      .number()
      .int()
      .min(HIDDEN_PHYSICS_BOUNDS.dormancyDays.min)
      .max(HIDDEN_PHYSICS_BOUNDS.dormancyDays.max)
      .default(HIDDEN_PHYSICS_BOUNDS.dormancyDays.defaultDays),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .superRefine((u, ctx) => {
    if (u.state === 'ATTUNED' || u.state === 'DORMANT_GRACE') {
      if (!u.ownerPlayerId || u.manifestedNodeId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'ATTUNED/DORMANT_GRACE requires ownerPlayerId and null manifestedNodeId',
        });
      }
    } else if (u.state === 'MANIFESTED_WORLD') {
      if (u.ownerPlayerId !== null || !u.manifestedNodeId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'MANIFESTED_WORLD requires null ownerPlayerId and non-null manifestedNodeId',
        });
      }
    } else if (u.ownerPlayerId !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${u.state} must not have an ownerPlayerId`,
      });
    }
  });
export type WorldUniqueRecord = z.infer<typeof WorldUniqueRecordSchema>;

/** 13. unique_lineage_ledger */
export const UniqueLineageEntrySchema = z.object({
  id: z.number().int().positive().optional(),
  uniqueId: z.string().min(1),
  eventType: z.string().min(1),
  fromPlayerId: z.string().min(1).nullable().default(null),
  toPlayerId: z.string().min(1).nullable().default(null),
  nodeId: z.string().min(1).nullable().default(null),
  chronicleNote: z.string().min(1),
  occurredAt: z.string().datetime(),
});
export type UniqueLineageEntry = z.infer<typeof UniqueLineageEntrySchema>;

/** 14. verdict_audit_log (Immutable hidden mechanical ledger — D8) */
export const CsprngRollRecordSchema = z.object({
  seedRef: z.string().min(1).optional(),
  dice: z.array(z.number().int().min(1)).min(1),
  highest: z.number().int().min(1),
  tacticalMod: z.number().int().min(-3).max(3).default(0),
  outcomeTier: OutcomeTierSchema,
});
export type CsprngRollRecord = z.infer<typeof CsprngRollRecordSchema>;

export const VerdictAuditRecordSchema = z.object({
  id: z.number().int().positive().optional(),
  roomId: z.string().min(1),
  roomEpoch: z.number().int().min(1),
  roomSeq: z.number().int().min(0),
  tickBatchId: z.string().min(1),
  actorIds: z.array(z.string().min(1)).min(1),
  lane: VerdictLaneSchema,
  rawInputsJson: z.unknown(),
  intentJson: z.unknown(),
  conservationCheck: z.record(z.unknown()).nullable().default(null),
  position: BladesPositionSchema.nullable().default(null),
  effect: BladesEffectSchema.nullable().default(null),
  csprngRoll: CsprngRollRecordSchema.nullable().default(null),
  stateDiffPatch: z.array(StateDiffOpSchema),
  proseOutput: z.string(),
  llmCostMicroUsd: z.number().int().min(0).default(0),
  totalLatencyMs: z.number().int().min(0).default(0),
  createdAt: z.string().datetime(),
});
export type VerdictAuditRecord = z.infer<typeof VerdictAuditRecordSchema>;

/** 15. room_public_narration (Shared 90% prose per (room_id, room_seq)) */
export const RoomPublicNarrationSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  roomSeq: z.number().int().min(0),
  tickBatchId: z.string().min(1),
  publicProseText: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type RoomPublicNarration = z.infer<typeof RoomPublicNarrationSchema>;

/** 16. player_chronicle_entries (Per-player Fog-of-War timeline) */
export const PlayerChronicleEntrySchema = z
  .object({
    id: z.number().int().positive().optional(),
    playerId: z.string().min(1),
    roomId: z.string().min(1),
    roomSeq: z.number().int().min(0),
    entryKind: ChronicleEntryKindSchema,
    publicNarrationId: z.string().min(1).nullable().default(null),
    privateProseText: z.string().min(1).nullable().default(null),
    playerInputEcho: z.string().nullable().default(null),
    createdAt: z.string().datetime(),
  })
  .refine(
    (e) => e.publicNarrationId !== null || e.privateProseText !== null,
    'Chronicle entry must reference publicNarrationId or contain privateProseText',
  );
export type PlayerChronicleEntry = z.infer<typeof PlayerChronicleEntrySchema>;

/** Room Entry Snapshot (Temporal Fog-of-War payload on joining active room) */
export const RoomEntrySnapshotSchema = z.object({
  roomNodeId: z.string().min(1),
  recipientPlayerId: z.string().min(1),
  entrySeq: z.number().int().min(0),
  derivedFrom: z.object({
    baseSkinRef: z.string(),
    activeAmbientFlags: z.array(z.string()),
    visibleProps: z.array(z.string()),
    visibleOccupantIds: z.array(z.string()),
    visibleNpcIds: z.array(z.string()),
    perceivedManaBand: ManaDensityBandSchema,
    privatePerceptionHooks: z.array(z.string()),
  }),
  renderedEntryProse: z.string().min(1),
});
export type RoomEntrySnapshot = z.infer<typeof RoomEntrySnapshotSchema>;
