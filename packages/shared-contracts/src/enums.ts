import { z } from 'zod';

/** Tiered Mutability Zones (D5) */
export const MutabilityZoneSchema = z.enum([
  'CORE_HUB',
  'CIVILIZED_FRONTIER',
  'LAWLESS_WILDERNESS',
]);
export type MutabilityZone = z.infer<typeof MutabilityZoneSchema>;

/** 3-Lane Safe Adjudication Router (D8, D15) */
export const VerdictLaneSchema = z.enum([
  'LANE_A_DETERMINISTIC',
  'LANE_B_SOCIAL',
  'LANE_C_NEURO_SYMBOLIC',
]);
export type VerdictLane = z.infer<typeof VerdictLaneSchema>;

/** 1-of-1 World-Unique State Machine (D10, D11) */
export const UniqueStateSchema = z.enum([
  'FORGING_SANDBOX',
  'UNMANIFESTED_POOL',
  'MANIFESTED_WORLD',
  'ATTUNED',
  'DORMANT_GRACE',
  'RECLAIMED_SEEDING',
]);
export type UniqueState = z.infer<typeof UniqueStateSchema>;

/** First-Principles Precedent Registry Lifecycle (D14) */
export const PrecedentStatusSchema = z.enum([
  'PROPOSED',
  'VERIFIED_CONSERVATION',
  'FROZEN_CANON',
  'REJECTED_ARCHIVE',
  'REVOKED',
]);
export type PrecedentStatus = z.infer<typeof PrecedentStatusSchema>;

/** Hierarchical Lazy LOD Levels L0..L6 (D4) */
export const LodLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6']);
export type LodLevel = z.infer<typeof LodLevelSchema>;

export const LodDepthSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
export type LodDepth = z.infer<typeof LodDepthSchema>;

export const LOD_LEVEL_TO_DEPTH: Record<LodLevel, LodDepth> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
  L6: 6,
};

export const DEPTH_TO_LOD_LEVEL: Record<LodDepth, LodLevel> = {
  0: 'L0',
  1: 'L1',
  2: 'L2',
  3: 'L3',
  4: 'L4',
  5: 'L5',
  6: 'L6',
};

/** Lazy LOD Materialization Lifecycle (D4) */
export const LodStateSchema = z.enum([
  'UNSEEDED',
  'STUBBED',
  'MATERIALIZED',
  'HIBERNATED',
]);
export type LodState = z.infer<typeof LodStateSchema>;

/** 3-Tier Lazy NPC LOD (D5) */
export const NpcLodTierSchema = z.enum(['CROWD', 'STUB', 'ACTOR']);
export type NpcLodTier = z.infer<typeof NpcLodTierSchema>;

/** Faction Territory Contest Lifecycle (D6, D7) */
export const ContestStateSchema = z.enum([
  'STABLE',
  'CONTESTED',
  'SIEGE_WARNING',
  'UNDER_SIEGE',
  'FALLEN',
]);
export type ContestState = z.infer<typeof ContestStateSchema>;

/** Blades-in-the-Dark Position Dial (D8) */
export const BladesPositionSchema = z.enum([
  'CONTROLLED',
  'RISKY',
  'DESPERATE',
]);
export type BladesPosition = z.infer<typeof BladesPositionSchema>;

/** Blades-in-the-Dark Effect Dial (D8) */
export const BladesEffectSchema = z.enum([
  'ZERO',
  'LIMITED',
  'STANDARD',
  'GREAT',
]);
export type BladesEffect = z.infer<typeof BladesEffectSchema>;

/** Deterministic Server CSPRNG Outcome Tier (D8) */
export const OutcomeTierSchema = z.enum([
  'CRIT_SUCCESS',
  'FULL_SUCCESS',
  'PARTIAL_SUCCESS',
  'FAILURE',
]);
export type OutcomeTier = z.infer<typeof OutcomeTierSchema>;

/** Ambient Mana Particle Density Bands (D14) */
export const ManaDensityBandSchema = z.enum([
  'ARID',
  'NORMAL',
  'DENSE',
  'SATURATED',
]);
export type ManaDensityBand = z.infer<typeof ManaDensityBandSchema>;

/** Per-Player Chronicle Fog-of-War Entry Kinds (D3, D9) */
export const ChronicleEntryKindSchema = z.enum([
  'ROOM_ENTRY_SNAPSHOT',
  'PUBLIC_SCENE',
  'PRIVATE_CUE',
  'WHISPER_EXCHANGE',
  'SYSTEM_CHRONICLE',
]);
export type ChronicleEntryKind = z.infer<typeof ChronicleEntryKindSchema>;

/** Adaptive Room-Actor Concurrency Modes (D9) */
export const RoomConcurrencyModeSchema = z.enum([
  'SOLO_FIFO',
  'ADAPTIVE_BATCH',
  'TACTICAL_ROUND',
]);
export type RoomConcurrencyMode = z.infer<typeof RoomConcurrencyModeSchema>;
