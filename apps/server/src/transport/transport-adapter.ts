import type {
  ChronicleEntryKind,
  OriginHook,
  RoomActorMode,
  RoomEntrySnapshot,
  ServerFrame,
  TransportKind,
} from '@pjow/protocol';

export interface InboundChatEvent {
  transport: TransportKind;
  playerId: string;
  sessionId: string;
  clientMessageId: string;
  rawText: string;
  timestampMs: number;
  subLocaleTag?: string;
  whisperTargetIds?: string[];
}

export interface ScopedNarrationStream {
  roomId: string;
  roomSeq: number;
  tickBatchId: string;
  /**
   * Player IDs present in the room at `roomSeq` (`players.joined_room_seq <= roomSeq`).
   * Late joiners are strictly excluded.
   */
  publicRecipientIds: string[];
  /** Optional map of playerId -> original player input text for chronicle echo. */
  playerInputEchoByPlayer?: Record<string, string>;
  /** Raw narrator token stream formatted with `---PUBLIC---` / `---PRIVATE:<uuid>---` / `---END---`. */
  rawNarratorStream: AsyncIterable<string>;
}

export interface ScopedStreamFanOutResult {
  streamId: string;
  publicProse: string;
  privateCuesByPlayer: Record<string, string>;
  droppedUnknownPlayerIds: string[];
  publicCursorByPlayer: Record<string, number>;
  privateCursorByPlayer: Record<string, number>;
  ttftMs: number;
}

export interface DeliverPrivateEntryParams {
  playerId: string;
  roomId: string;
  roomSeq: number;
  entryKind: Exclude<ChronicleEntryKind, 'PUBLIC_SCENE'>;
  proseText: string;
  locationTitle?: string;
  snapshot?: RoomEntrySnapshot;
  playerInputEcho?: string | null;
}

export interface DeliverWhisperParams {
  roomId: string;
  roomSeq: number;
  subLocaleTag: string;
  whisperRecipientIds: string[];
  whisperProse: string;
  vagueObserverIds?: string[];
  vagueObserverCue?: string;
  senderPlayerId?: string;
  senderInputEcho?: string;
}

export interface AuthHelloContext {
  token?: string;
  inviteKey?: string;
  turnstileToken?: string;
  playerId?: string;
  characterName?: string;
  originHookId?: string;
  lastCursorId?: number;
  remoteAddress?: string;
}

export interface AuthWelcomeSession {
  playerId: string;
  sessionId: string;
  characterName: string;
  roomId: string;
  roomSeq: number;
  onboardingRequired?: boolean;
  originHooks?: OriginHook[];
}

/**
 * Transport Abstraction Layer (Spec 03 §4.1, D3/D3b).
 * `WebSocketSpaAdapter` is the primary v0.1 Alpha & v1+ implementation.
 */
export interface TransportAdapter {
  readonly kind: TransportKind;
  start(onInbound: (event: InboundChatEvent) => Promise<void>): Promise<void>;
  stop(): Promise<void>;

  /** Sends subtle atmospheric processing pulse (<50ms) to room recipients. */
  signalRoomProcessing(
    roomId: string,
    recipientPlayerIds: string[],
    roomSeq: number,
    mode: RoomActorMode,
  ): Promise<void>;

  /**
   * Streams 90% Public Prose live (<1s TTFT) via 24-char lookahead splitter strictly to
   * sockets with `joined_room_seq <= roomSeq`, routes 10% Private Cues exclusively to
   * target sockets, and persists `room_public_narration` + `player_chronicle_entries`.
   */
  fanOutScopedStream(stream: ScopedNarrationStream): Promise<ScopedStreamFanOutResult>;

  /** Delivers a private entry (Room Entry Snapshot, Private Cue, Whisper, System Chronicle). */
  deliverPrivateEntry(params: DeliverPrivateEntryParams): Promise<{ cursorId: number }>;

  /** Delivers sub-room scoped whispers (`players.sub_locale_tag`) with zero leakage to outsiders. */
  deliverWhisper(params: DeliverWhisperParams): Promise<void>;

  /** Direct server frame delivery to a connected player socket (if online). */
  sendFrameToPlayer(playerId: string, frame: ServerFrame): boolean;
}
