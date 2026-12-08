import { z } from 'zod';
import {
  ChronicleEntrySchema,
  OriginHookSchema,
  RoomEntrySnapshotSchema,
} from './domain.js';
import { RoomActorModeSchema, StreamChannelSchema } from './enums.js';

/**
 * Client -> Server WebSocket Frames (Spec 03 §4.5 + Alpha Invite & Whisper Scoping).
 */
export const AuthHelloFrameSchema = z.object({
  type: z.literal('auth.hello'),
  token: z.string().optional(),
  inviteKey: z.string().optional(),
  turnstileToken: z.string().optional(),
  playerId: z.string().optional(),
  characterName: z.string().min(1).max(64).optional(),
  originHookId: z.string().optional(),
  lastCursorId: z.number().int().nonnegative().optional(),
});

export const ActionSubmitFrameSchema = z.object({
  type: z.literal('action.submit'),
  clientMessageId: z.string().min(1),
  text: z.string().min(1).max(400),
  subLocaleTag: z.string().min(1).max(64).optional(),
  whisperTargetIds: z.array(z.string().min(1)).optional(),
});

export const WhisperIntentFrameSchema = z.object({
  type: z.literal('whisper.intent'),
  clientMessageId: z.string().min(1),
  targetPlayerIds: z.array(z.string().min(1)).min(1),
  subLocaleTag: z.string().min(1).max(64).optional(),
  text: z.string().min(1).max(400),
});

export const ChronicleSyncRequestFrameSchema = z.object({
  type: z.literal('chronicle.sync_request'),
  afterCursorId: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(100).default(50),
});

export const HydrateChronicleRequestFrameSchema = z.object({
  type: z.literal('hydrate_chronicle'),
  afterCursorId: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(100).default(50),
});

export const PingFrameSchema = z.object({
  type: z.literal('ping'),
  ts: z.number(),
});

export const ClientFrameSchema = z.discriminatedUnion('type', [
  AuthHelloFrameSchema,
  ActionSubmitFrameSchema,
  WhisperIntentFrameSchema,
  ChronicleSyncRequestFrameSchema,
  HydrateChronicleRequestFrameSchema,
  PingFrameSchema,
]);
export type ClientFrame = z.infer<typeof ClientFrameSchema>;

/** Canonical Spec 03 §4.5 alias */
export const ClientToServerFrameSchema = ClientFrameSchema;
export type ClientToServerFrame = ClientFrame;

/**
 * Server -> Client WebSocket Frames (Spec 03 §4.5 + 90/10 Live Streaming & Fog of War).
 */
export const AuthWelcomeFrameSchema = z.object({
  type: z.literal('auth.welcome'),
  playerId: z.string().min(1),
  sessionId: z.string().min(1),
  characterName: z.string().min(1),
  roomId: z.string().min(1),
  roomSeq: z.number().int().nonnegative(),
  lastCursorId: z.number().int().nonnegative(),
  onboardingRequired: z.boolean().optional(),
  originHooks: z.array(OriginHookSchema).optional(),
});

export const PresenceProcessingFrameSchema = z.object({
  type: z.literal('presence.processing'),
  roomSeq: z.number().int().nonnegative(),
  mode: RoomActorModeSchema,
});

export const SceneStreamStartFrameSchema = z.object({
  type: z.literal('scene.stream.start'),
  streamId: z.string().min(1),
  roomSeq: z.number().int().nonnegative(),
});

export const SceneStreamDeltaFrameSchema = z.object({
  type: z.literal('scene.stream.delta'),
  streamId: z.string().min(1),
  delta: z.string(),
  roomSeq: z.number().int().nonnegative().optional(),
});

export const PublicChunkFrameSchema = z.object({
  type: z.literal('public_chunk'),
  streamId: z.string().min(1),
  roomSeq: z.number().int().nonnegative(),
  delta: z.string(),
});

export const SceneStreamEndFrameSchema = z.object({
  type: z.literal('scene.stream.end'),
  streamId: z.string().min(1),
  cursorId: z.number().int().nonnegative(),
  roomSeq: z.number().int().nonnegative().optional(),
});

export const StreamEndFrameSchema = z.object({
  type: z.literal('stream_end'),
  streamId: z.string().min(1),
  cursorId: z.number().int().nonnegative(),
  roomSeq: z.number().int().nonnegative(),
});

export const CuePrivateFrameSchema = z.object({
  type: z.literal('cue.private'),
  cursorId: z.number().int().nonnegative(),
  roomSeq: z.number().int().nonnegative(),
  kind: z.enum(['PRIVATE_CUE', 'WHISPER_EXCHANGE', 'SYSTEM_CHRONICLE']),
  prose: z.string(),
  channel: StreamChannelSchema.optional(),
});

export const PrivateChunkFrameSchema = z.object({
  type: z.literal('private_chunk'),
  streamId: z.string().min(1),
  cursorId: z.number().int().nonnegative().optional(),
  roomSeq: z.number().int().nonnegative(),
  kind: z.enum(['PRIVATE_CUE', 'WHISPER_EXCHANGE', 'SYSTEM_CHRONICLE']),
  delta: z.string(),
});

export const RoomEntrySnapshotFrameSchema = z.object({
  type: z.literal('room.entry_snapshot'),
  cursorId: z.number().int().nonnegative(),
  roomSeq: z.number().int().nonnegative(),
  roomId: z.string().min(1).optional(),
  locationTitle: z.string().min(1),
  prose: z.string(),
  snapshot: RoomEntrySnapshotSchema.optional(),
});

export const ChronicleSyncResponseFrameSchema = z.object({
  type: z.literal('chronicle.sync_response'),
  entries: z.array(ChronicleEntrySchema),
  latestCursorId: z.number().int().nonnegative().optional(),
});

export const HydrateChronicleResponseFrameSchema = z.object({
  type: z.literal('hydrate_chronicle'),
  entries: z.array(ChronicleEntrySchema),
  latestCursorId: z.number().int().nonnegative(),
});

export const PongFrameSchema = z.object({
  type: z.literal('pong'),
  ts: z.number(),
  serverTs: z.number(),
});

export const ErrorDiegeticFrameSchema = z.object({
  type: z.literal('error.diegetic'),
  code: z
    .enum([
      'RATE_LIMITED',
      'AUTH_FAILED',
      'INVALID_FRAME',
      'MODERATION_BLOCKED',
      'CIRCUIT_BREAKER',
      'INTERNAL',
    ])
    .optional(),
  message: z.string().min(1),
  retryAfterMs: z.number().int().nonnegative().optional(),
});

export const ServerFrameSchema = z.discriminatedUnion('type', [
  AuthWelcomeFrameSchema,
  PresenceProcessingFrameSchema,
  SceneStreamStartFrameSchema,
  SceneStreamDeltaFrameSchema,
  PublicChunkFrameSchema,
  SceneStreamEndFrameSchema,
  StreamEndFrameSchema,
  CuePrivateFrameSchema,
  PrivateChunkFrameSchema,
  RoomEntrySnapshotFrameSchema,
  ChronicleSyncResponseFrameSchema,
  HydrateChronicleResponseFrameSchema,
  PongFrameSchema,
  ErrorDiegeticFrameSchema,
]);
export type ServerFrame = z.infer<typeof ServerFrameSchema>;

/** Canonical Spec 03 §4.5 alias */
export const ServerToClientFrameSchema = ServerFrameSchema;
export type ServerToClientFrame = ServerFrame;

export function parseClientFrame(raw: unknown) {
  return ClientFrameSchema.safeParse(raw);
}

export function parseServerFrame(raw: unknown) {
  return ServerFrameSchema.safeParse(raw);
}
