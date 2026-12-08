import { z } from 'zod';

export const LOD_LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6'] as const;
export const LodLevelSchema = z.enum(LOD_LEVELS);
export type LodLevel = z.infer<typeof LodLevelSchema>;

export const LOD_STATES = ['UNSEEDED', 'STUBBED', 'MATERIALIZED', 'HIBERNATED'] as const;
export const LodStateSchema = z.enum(LOD_STATES);
export type LodState = z.infer<typeof LodStateSchema>;

export const MUTABILITY_ZONES = [
  'CORE_HUB',
  'CIVILIZED_FRONTIER',
  'LAWLESS_WILDERNESS',
] as const;
export const MutabilityZoneSchema = z.enum(MUTABILITY_ZONES);
export type MutabilityZone = z.infer<typeof MutabilityZoneSchema>;

export const NPC_LODS = ['CROWD', 'STUB', 'ACTOR'] as const;
export const NpcLodSchema = z.enum(NPC_LODS);
export type NpcLod = z.infer<typeof NpcLodSchema>;

export const PRECEDENT_STATUSES = [
  'PROPOSED',
  'VERIFIED_CONSERVATION',
  'FROZEN_CANON',
  'REJECTED_ARCHIVE',
  'REVOKED',
] as const;
export const PrecedentStatusSchema = z.enum(PRECEDENT_STATUSES);
export type PrecedentStatus = z.infer<typeof PrecedentStatusSchema>;

export const UNIQUE_STATES = [
  'FORGING_SANDBOX',
  'UNMANIFESTED_POOL',
  'MANIFESTED_WORLD',
  'ATTUNED',
  'DORMANT_GRACE',
  'RECLAIMED_SEEDING',
] as const;
export const UniqueStateSchema = z.enum(UNIQUE_STATES);
export type UniqueState = z.infer<typeof UniqueStateSchema>;

export const VERDICT_LANES = [
  'LANE_A_DETERMINISTIC',
  'LANE_B_SOCIAL',
  'LANE_C_NEURO_SYMBOLIC',
] as const;
export const VerdictLaneSchema = z.enum(VERDICT_LANES);
export type VerdictLane = z.infer<typeof VerdictLaneSchema>;

export const BITD_POSITIONS = [
  'CONTROLLED',
  'RISKY',
  'DESPERATE',
  'IMPOSSIBLE',
  'TRIVIAL',
] as const;
export const BitdPositionSchema = z.enum(BITD_POSITIONS);
export type BitdPosition = z.infer<typeof BitdPositionSchema>;

export const BITD_EFFECTS = [
  'ZERO',
  'LIMITED',
  'STANDARD',
  'GREAT',
  'EXTREME',
] as const;
export const BitdEffectSchema = z.enum(BITD_EFFECTS);
export type BitdEffect = z.infer<typeof BitdEffectSchema>;

export const CHRONICLE_ENTRY_KINDS = [
  'ROOM_ENTRY_SNAPSHOT',
  'PUBLIC_SCENE',
  'PRIVATE_CUE',
  'WHISPER_EXCHANGE',
  'SYSTEM_CHRONICLE',
] as const;
export const ChronicleEntryKindSchema = z.enum(CHRONICLE_ENTRY_KINDS);
export type ChronicleEntryKind = z.infer<typeof ChronicleEntryKindSchema>;

export const ROOM_ACTOR_MODES = [
  'SOLO_FIFO',
  'ADAPTIVE_BATCH',
  'TACTICAL_ROUND',
] as const;
export const RoomActorModeSchema = z.enum(ROOM_ACTOR_MODES);
export type RoomActorMode = z.infer<typeof RoomActorModeSchema>;
export type RoomConcurrencyMode = RoomActorMode;

export const STREAM_CHANNELS = [
  'PUBLIC',
  'PRIVATE',
  'WHISPER',
  'SYSTEM',
] as const;
export const StreamChannelSchema = z.enum(STREAM_CHANNELS);
export type StreamChannel = z.infer<typeof StreamChannelSchema>;

export const MANA_BANDS = ['ARID', 'NORMAL', 'DENSE', 'SATURATED'] as const;
export const ManaBandSchema = z.enum(MANA_BANDS);
export type ManaBand = z.infer<typeof ManaBandSchema>;

export const LLM_TIERS = [
  'NANO_CLASSIFIER',
  'FAST_WORKHORSE',
  'MID_CREATIVE',
  'FRONTIER_REASONER',
] as const;
export const LlmTierSchema = z.enum(LLM_TIERS);
export type LlmTier = z.infer<typeof LlmTierSchema>;

export const TRANSPORT_KINDS = [
  'WEB_SPA',
  'MOBILE_NATIVE',
  'TERMINAL',
] as const;
export const TransportKindSchema = z.enum(TRANSPORT_KINDS);
export type TransportKind = z.infer<typeof TransportKindSchema>;

export const MILESTONE_IDS = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
export const MilestoneIdSchema = z.enum(MILESTONE_IDS);
export type MilestoneId = z.infer<typeof MilestoneIdSchema>;

export const EVAL_IDS = [
  'EVAL-01',
  'EVAL-02',
  'EVAL-03',
  'EVAL-04',
  'EVAL-05',
  'EVAL-06',
  'EVAL-07',
  'EVAL-08',
  'EVAL-09',
  'EVAL-10',
  'EVAL-11',
] as const;
export const EvalIdSchema = z.enum(EVAL_IDS);
export type EvalId = z.infer<typeof EvalIdSchema>;

export const EVAL_CATEGORIES = [
  'SECURITY_INJECTION',
  'AXIOM_PHYSICS',
  'PROSE_PURITY',
  'LOD_CONSISTENCY',
  'NPC_MEMORY',
  'UNIQUE_DSL_CAS',
  'CONCURRENCY_FOG_OF_WAR',
  'TONE_MODERATION',
  'PERF_COST',
] as const;
export const EvalCategorySchema = z.enum(EVAL_CATEGORIES);
export type EvalCategory = z.infer<typeof EvalCategorySchema>;
