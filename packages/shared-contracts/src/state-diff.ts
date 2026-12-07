import { z } from 'zod';
import { VerdictLaneSchema } from './enums.js';
import { WoundRecordSchema } from './physics.js';

/**
 * Exact 18 canonical StateDiffOp opcodes (Zero Direct LLM Writes).
 * Deliberately excludes MINT_CURRENCY, CREATE_PERMANENT_ITEM, and APPEND_NPC_PUBLIC_MEMORY.
 */
export const CANONICAL_STATE_DIFF_OPS = [
  'MODIFY_BODY_INTEGRITY',
  'MODIFY_MANA_RESERVE',
  'MODIFY_STAMINA',
  'MODIFY_TOXICITY',
  'APPLY_STATUS',
  'REMOVE_STATUS',
  'CONSUME_ITEM',
  'TRANSFER_STANDARD_ITEM',
  'DAMAGE_PROP',
  'SET_PROP_TAG',
  'SET_ROOM_AMBIENT_FLAG',
  'SPAWN_EPHEMERAL_PROP',
  'MOVE_ENTITY_LOCAL',
  'MODIFY_NPC_RELATION',
  'KILL_NPC',
  'PROPOSE_PLAYER_NODE',
  'CLAIM_MANIFESTED_UNIQUE',
  'EMIT_WORLD_EVENT',
] as const;

export const LANE_B_ALLOWED_OPS = ['MODIFY_NPC_RELATION'] as const;
export const LANE_B_RELATION_DELTA_CLAMP = 5;

export const ModifyBodyIntegrityOpSchema = z.object({
  op: z.literal('MODIFY_BODY_INTEGRITY'),
  targetId: z.string().min(1),
  delta: z.number().min(-100).max(100),
  wound: WoundRecordSchema.optional(),
});

export const ModifyManaReserveOpSchema = z.object({
  op: z.literal('MODIFY_MANA_RESERVE'),
  actorId: z.string().min(1),
  delta: z.number(),
  deltaHeat: z.number().optional(),
});

export const ModifyStaminaOpSchema = z.object({
  op: z.literal('MODIFY_STAMINA'),
  actorId: z.string().min(1),
  delta: z.number(),
});

export const ModifyToxicityOpSchema = z.object({
  op: z.literal('MODIFY_TOXICITY'),
  targetId: z.string().min(1),
  delta: z.number().min(-100).max(100),
  venomTag: z.string().min(1).optional(),
});

export const ApplyStatusOpSchema = z.object({
  op: z.literal('APPLY_STATUS'),
  targetId: z.string().min(1),
  statusTag: z.string().min(1),
  durationSec: z.number().int().positive().optional(),
});

export const RemoveStatusOpSchema = z.object({
  op: z.literal('REMOVE_STATUS'),
  targetId: z.string().min(1),
  statusTag: z.string().min(1),
});

export const ConsumeItemOpSchema = z.object({
  op: z.literal('CONSUME_ITEM'),
  actorId: z.string().min(1),
  itemId: z.string().min(1),
  quantity: z.number().int().positive(),
});

export const TransferStandardItemOpSchema = z.object({
  op: z.literal('TRANSFER_STANDARD_ITEM'),
  fromEntityId: z.string().min(1),
  toEntityId: z.string().min(1),
  itemId: z.string().min(1),
  quantity: z.number().int().positive(),
});

export const DamagePropOpSchema = z.object({
  op: z.literal('DAMAGE_PROP'),
  roomId: z.string().min(1),
  propId: z.string().min(1),
  severity: z.enum(['MINOR', 'BROKEN', 'DESTROYED']),
});

export const SetPropTagOpSchema = z.object({
  op: z.literal('SET_PROP_TAG'),
  roomId: z.string().min(1),
  propId: z.string().min(1),
  addTags: z.array(z.string().min(1)).optional(),
  removeTags: z.array(z.string().min(1)).optional(),
});

export const SetRoomAmbientFlagOpSchema = z.object({
  op: z.literal('SET_ROOM_AMBIENT_FLAG'),
  roomId: z.string().min(1),
  flag: z.string().min(1),
  value: z.union([z.boolean(), z.string(), z.number()]),
  ttlSec: z.number().int().positive().optional(),
});

export const SpawnEphemeralPropOpSchema = z.object({
  op: z.literal('SPAWN_EPHEMERAL_PROP'),
  roomId: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(z.string().min(1)).default([]),
  ttlSec: z.number().int().positive(),
});

export const MoveEntityLocalOpSchema = z.object({
  op: z.literal('MOVE_ENTITY_LOCAL'),
  entityId: z.string().min(1),
  fromRoomId: z.string().min(1).optional(),
  toRoomId: z.string().min(1),
});

export const ModifyNpcRelationOpSchema = z.object({
  op: z.literal('MODIFY_NPC_RELATION'),
  npcId: z.string().min(1),
  playerId: z.string().min(1),
  trustDelta: z.number().int().min(-100).max(100).optional(),
  fearDelta: z.number().int().min(-100).max(100).optional(),
  respectDelta: z.number().int().min(-100).max(100).optional(),
  privateMemory: z
    .object({
      summary: z.string().min(1),
      salience: z.number().int().min(1).max(10),
    })
    .optional(),
});

export const KillNpcOpSchema = z.object({
  op: z.literal('KILL_NPC'),
  npcId: z.string().min(1),
  killerEntityId: z.string().min(1).optional(),
  causeSummary: z.string().min(1),
});

export const ProposePlayerNodeOpSchema = z.object({
  op: z.literal('PROPOSE_PLAYER_NODE'),
  parentNodeId: z.string().min(1),
  founderPlayerId: z.string().min(1),
  factionId: z.string().min(1).optional(),
  proposalKind: z.enum(['POI', 'STRONGHOLD']),
  nodeSpecJson: z.record(z.unknown()),
});

export const ClaimManifestedUniqueOpSchema = z.object({
  op: z.literal('CLAIM_MANIFESTED_UNIQUE'),
  uniqueId: z.string().min(1),
  roomId: z.string().min(1),
  actorId: z.string().min(1),
  expectedVersion: z.number().int().min(1),
});

export const EmitWorldEventOpSchema = z.object({
  op: z.literal('EMIT_WORLD_EVENT'),
  roomId: z.string().min(1),
  eventType: z.string().min(1),
  severity: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  summaryProse: z.string().min(1).optional(),
  payload: z.record(z.unknown()).default({}),
});

export const StateDiffOpSchema = z.discriminatedUnion('op', [
  ModifyBodyIntegrityOpSchema,
  ModifyManaReserveOpSchema,
  ModifyStaminaOpSchema,
  ModifyToxicityOpSchema,
  ApplyStatusOpSchema,
  RemoveStatusOpSchema,
  ConsumeItemOpSchema,
  TransferStandardItemOpSchema,
  DamagePropOpSchema,
  SetPropTagOpSchema,
  SetRoomAmbientFlagOpSchema,
  SpawnEphemeralPropOpSchema,
  MoveEntityLocalOpSchema,
  ModifyNpcRelationOpSchema,
  KillNpcOpSchema,
  ProposePlayerNodeOpSchema,
  ClaimManifestedUniqueOpSchema,
  EmitWorldEventOpSchema,
]);
export type StateDiffOp = z.infer<typeof StateDiffOpSchema>;

export const StateDiffPatchSchema = z.object({
  patchId: z.string().min(1),
  turnId: z.string().min(1).optional(),
  roomId: z.string().min(1),
  expectedRoomEpoch: z.number().int().min(1),
  lane: VerdictLaneSchema,
  ops: z.array(StateDiffOpSchema),
});
export type StateDiffPatch = z.infer<typeof StateDiffPatchSchema>;
