import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  parseClientFrame,
  STREAM_LOOKAHEAD_CHARS,
  type RoomActorMode,
  type ServerFrame,
} from '@pjow/protocol';
import {
  InMemoryChronicleRepository,
  type ChronicleRepository,
} from '../chronicle/repository.js';
import { NarratorStreamSplitter } from './stream-splitter.js';
import type {
  AuthHelloContext,
  AuthWelcomeSession,
  DeliverPrivateEntryParams,
  DeliverWhisperParams,
  InboundChatEvent,
  ScopedNarrationStream,
  ScopedStreamFanOutResult,
  TransportAdapter,
} from './transport-adapter.js';

export interface WebSocketAuthResult {
  ok: boolean;
  session?: AuthWelcomeSession;
  errorCode?: 'AUTH_FAILED' | 'RATE_LIMITED';
  errorMessage?: string;
}

export interface WebSocketRateCheckResult {
  allowed: boolean;
  retryAfterMs?: number;
  diegeticReason?: string;
}

export interface WebSocketSpaAdapterConfig {
  /** Port to listen on (0 for ephemeral test port). Ignored if `server` or `noServer` is provided. */
  port?: number;
  host?: string;
  path?: string;
  server?: HttpServer;
  noServer?: boolean;
  chronicleRepository?: ChronicleRepository;
  lookaheadChars?: number;
  /** Optional auth verifier (invite key / Turnstile / token). Defaults to auto-session for local dev. */
  authenticate?: (ctx: AuthHelloContext) => Promise<WebSocketAuthResult>;
  /** Optional WSS connection guard (per-IP cap). */
  checkConnectionAllowed?: (remoteAddress: string) => WebSocketRateCheckResult;
  onConnectionClosed?: (remoteAddress: string, playerId?: string) => void;
  /** Optional per-player inbound message rate limiter & dedup check. */
  checkMessageAllowed?: (playerId: string, rawText: string) => Promise<WebSocketRateCheckResult>;
}

interface AuthenticatedSocketState {
  ws: WebSocket;
  playerId: string;
  sessionId: string;
  characterName: string;
  remoteAddress: string;
  seenMessageIds: Set<string>;
}

/**
 * Primary `TransportAdapter` over WebSockets (`ws`) for the Minimalist Pure-Chat Web UI
 * SPA/PWA (Spec 03 §4.1–§4.5, D3/D3b/D8/D9).
 */
export class WebSocketSpaAdapter implements TransportAdapter {
  readonly kind = 'WEB_SPA' as const;

  private readonly port: number;
  private readonly host: string;
  private readonly path: string;
  private readonly httpServer?: HttpServer;
  private readonly noServer: boolean;
  private readonly chronicle: ChronicleRepository;
  private readonly lookaheadChars: number;
  private readonly authenticateFn?: (ctx: AuthHelloContext) => Promise<WebSocketAuthResult>;
  private readonly checkConnectionAllowed?: (remoteAddress: string) => WebSocketRateCheckResult;
  private readonly onConnectionClosed?: (remoteAddress: string, playerId?: string) => void;
  private readonly checkMessageAllowed?: (
    playerId: string,
    rawText: string,
  ) => Promise<WebSocketRateCheckResult>;

  private wss: WebSocketServer | null = null;
  private onInboundHandler: ((event: InboundChatEvent) => Promise<void>) | null = null;
  private readonly socketsByPlayerId = new Map<string, AuthenticatedSocketState>();
  private readonly stateBySocket = new Map<WebSocket, AuthenticatedSocketState>();
  private boundPort: number | null = null;

  constructor(config: WebSocketSpaAdapterConfig = {}) {
    this.port = config.port ?? 0;
    this.host = config.host ?? '127.0.0.1';
    this.path = config.path ?? '/ws';
    this.httpServer = config.server;
    this.noServer = config.noServer ?? false;
    this.chronicle = config.chronicleRepository ?? new InMemoryChronicleRepository();
    this.lookaheadChars = config.lookaheadChars ?? STREAM_LOOKAHEAD_CHARS;
    this.authenticateFn = config.authenticate;
    this.checkConnectionAllowed = config.checkConnectionAllowed;
    this.onConnectionClosed = config.onConnectionClosed;
    this.checkMessageAllowed = config.checkMessageAllowed;
  }

  getChronicleRepository(): ChronicleRepository {
    return this.chronicle;
  }

  getPort(): number {
    if (this.boundPort === null) {
      throw new Error('WebSocketSpaAdapter is not listening on a TCP port');
    }
    return this.boundPort;
  }

  getUrl(): string {
    return `ws://${this.host}:${this.getPort()}${this.path}`;
  }

  getConnectedPlayerIds(): string[] {
    return [...this.socketsByPlayerId.keys()];
  }

  async start(onInbound: (event: InboundChatEvent) => Promise<void>): Promise<void> {
    if (this.wss) {
      return;
    }
    this.onInboundHandler = onInbound;

    await new Promise<void>((resolve, reject) => {
      const wss = this.noServer
        ? new WebSocketServer({ noServer: true })
        : this.httpServer
          ? new WebSocketServer({ server: this.httpServer, path: this.path })
          : new WebSocketServer({ host: this.host, port: this.port, path: this.path });

      this.wss = wss;

      wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
        this.handleConnection(ws, req);
      });

      if (this.noServer || this.httpServer) {
        resolve();
        return;
      }

      wss.once('listening', () => {
        const addr = wss.address();
        if (addr && typeof addr === 'object') {
          this.boundPort = addr.port;
        }
        resolve();
      });

      wss.once('error', (err) => {
        reject(err);
      });
    });
  }

  async stop(): Promise<void> {
    const wss = this.wss;
    if (!wss) {
      return;
    }
    this.wss = null;
    this.boundPort = null;

    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // Ignore already-closed sockets during shutdown
      }
    }
    this.socketsByPlayerId.clear();
    this.stateBySocket.clear();

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  }

  sendFrameToPlayer(playerId: string, frame: ServerFrame): boolean {
    const conn = this.socketsByPlayerId.get(playerId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendRawFrame(conn.ws, frame);
    return true;
  }

  async signalRoomProcessing(
    _roomId: string,
    recipientPlayerIds: string[],
    roomSeq: number,
    mode: RoomActorMode,
  ): Promise<void> {
    const frame: ServerFrame = {
      type: 'presence.processing',
      roomSeq,
      mode,
    };
    for (const playerId of recipientPlayerIds) {
      this.sendFrameToPlayer(playerId, frame);
    }
  }

  async fanOutScopedStream(stream: ScopedNarrationStream): Promise<ScopedStreamFanOutResult> {
    const streamId = `str_${randomUUID().slice(0, 12)}`;
    const startedAtMs = Date.now();
    let firstTokenAtMs: number | null = null;

    // Enforce Temporal Fog of War (joined_room_seq <= stream.roomSeq) at transport layer too!
    const verifiedRecipients: string[] = [];
    for (const playerId of stream.publicRecipientIds) {
      const joinedSeq = await this.chronicle.getPlayerJoinedSeq(playerId, stream.roomId);
      if (joinedSeq !== null && joinedSeq > stream.roomSeq) {
        continue;
      }
      verifiedRecipients.push(playerId);
    }

    const startFrame: ServerFrame = {
      type: 'scene.stream.start',
      streamId,
      roomSeq: stream.roomSeq,
    };
    for (const playerId of verifiedRecipients) {
      this.sendFrameToPlayer(playerId, startFrame);
    }

    const splitter = new NarratorStreamSplitter({
      lookaheadChars: this.lookaheadChars,
      allowedPrivatePlayerIds: verifiedRecipients,
      callbacks: {
        onPublicDelta: (delta) => {
          if (firstTokenAtMs === null) {
            firstTokenAtMs = Date.now();
          }
          const deltaFrame: ServerFrame = {
            type: 'scene.stream.delta',
            streamId,
            roomSeq: stream.roomSeq,
            delta,
          };
          for (const playerId of verifiedRecipients) {
            this.sendFrameToPlayer(playerId, deltaFrame);
          }
        },
      },
    });

    for await (const chunk of stream.rawNarratorStream) {
      await splitter.push(chunk);
    }
    const splitResult = await splitter.finish();
    const ttftMs = firstTokenAtMs === null ? Date.now() - startedAtMs : firstTokenAtMs - startedAtMs;

    const publicCursorByPlayer: Record<string, number> = {};
    const privateCursorByPlayer: Record<string, number> = {};

    // Persist strictly 1 row in `room_public_narration` for the shared 90% scene
    let publicNarrationId: string | null = null;
    if (splitResult.publicProse.length > 0) {
      const saved = await this.chronicle.savePublicNarration({
        roomId: stream.roomId,
        roomSeq: stream.roomSeq,
        tickBatchId: stream.tickBatchId,
        publicProseText: splitResult.publicProse,
      });
      publicNarrationId = saved.id;
    }

    // Persist per-player `PUBLIC_SCENE` rows and send `scene.stream.end` with each player's cursorId
    for (const playerId of verifiedRecipients) {
      let cursorId = await this.chronicle.getLatestCursorId(playerId);
      if (publicNarrationId) {
        const entry = await this.chronicle.appendPlayerEntry({
          playerId,
          roomId: stream.roomId,
          roomSeq: stream.roomSeq,
          entryKind: 'PUBLIC_SCENE',
          publicNarrationId,
          privateProseText: null,
          playerInputEcho: stream.playerInputEchoByPlayer?.[playerId] ?? null,
        });
        cursorId = entry.cursorId;
      }
      publicCursorByPlayer[playerId] = cursorId;

      this.sendFrameToPlayer(playerId, {
        type: 'scene.stream.end',
        streamId,
        roomSeq: stream.roomSeq,
        cursorId,
      });
    }

    // Persist and route 10% Private Cues EXCLUSIVELY to each matching player socket
    for (const [targetPlayerId, privateProse] of Object.entries(splitResult.privateCuesByPlayer)) {
      if (!verifiedRecipients.includes(targetPlayerId)) {
        continue;
      }
      const entry = await this.chronicle.appendPlayerEntry({
        playerId: targetPlayerId,
        roomId: stream.roomId,
        roomSeq: stream.roomSeq,
        entryKind: 'PRIVATE_CUE',
        publicNarrationId: null,
        privateProseText: privateProse,
      });
      privateCursorByPlayer[targetPlayerId] = entry.cursorId;

      this.sendFrameToPlayer(targetPlayerId, {
        type: 'cue.private',
        cursorId: entry.cursorId,
        roomSeq: stream.roomSeq,
        kind: 'PRIVATE_CUE',
        prose: privateProse,
        channel: 'PRIVATE',
      });
    }

    return {
      streamId,
      publicProse: splitResult.publicProse,
      privateCuesByPlayer: splitResult.privateCuesByPlayer,
      droppedUnknownPlayerIds: splitResult.droppedUnknownPlayerIds,
      publicCursorByPlayer,
      privateCursorByPlayer,
      ttftMs,
    };
  }

  async deliverPrivateEntry(params: DeliverPrivateEntryParams): Promise<{ cursorId: number }> {
    if (params.entryKind === 'ROOM_ENTRY_SNAPSHOT') {
      await this.chronicle.setPlayerJoinedSeq(params.playerId, params.roomId, params.roomSeq);
    }

    const entry = await this.chronicle.appendPlayerEntry({
      playerId: params.playerId,
      roomId: params.roomId,
      roomSeq: params.roomSeq,
      entryKind: params.entryKind,
      publicNarrationId: null,
      privateProseText: params.proseText,
      playerInputEcho: params.playerInputEcho ?? null,
    });

    if (params.entryKind === 'ROOM_ENTRY_SNAPSHOT') {
      this.sendFrameToPlayer(params.playerId, {
        type: 'room.entry_snapshot',
        cursorId: entry.cursorId,
        roomSeq: params.roomSeq,
        roomId: params.roomId,
        locationTitle: params.locationTitle ?? params.snapshot?.locationTitle ?? 'Unknown Chamber',
        prose: params.proseText,
        snapshot: params.snapshot,
      });
    } else {
      this.sendFrameToPlayer(params.playerId, {
        type: 'cue.private',
        cursorId: entry.cursorId,
        roomSeq: params.roomSeq,
        kind: params.entryKind,
        prose: params.proseText,
        channel:
          params.entryKind === 'WHISPER_EXCHANGE'
            ? 'WHISPER'
            : params.entryKind === 'SYSTEM_CHRONICLE'
              ? 'SYSTEM'
              : 'PRIVATE',
      });
    }

    return { cursorId: entry.cursorId };
  }

  async deliverWhisper(params: DeliverWhisperParams): Promise<void> {
    // Whispers are NEVER saved to `room_public_narration`; only to participating players' chronicles.
    for (const recipientId of params.whisperRecipientIds) {
      await this.deliverPrivateEntry({
        playerId: recipientId,
        roomId: params.roomId,
        roomSeq: params.roomSeq,
        entryKind: 'WHISPER_EXCHANGE',
        proseText: params.whisperProse,
        playerInputEcho:
          params.senderPlayerId === recipientId ? (params.senderInputEcho ?? null) : null,
      });
    }

    if (params.vagueObserverIds && params.vagueObserverIds.length > 0 && params.vagueObserverCue) {
      for (const observerId of params.vagueObserverIds) {
        await this.deliverPrivateEntry({
          playerId: observerId,
          roomId: params.roomId,
          roomSeq: params.roomSeq,
          entryKind: 'PRIVATE_CUE',
          proseText: params.vagueObserverCue,
        });
      }
    }
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const remoteAddress = req.socket.remoteAddress ?? 'unknown';

    if (this.checkConnectionAllowed) {
      const check = this.checkConnectionAllowed(remoteAddress);
      if (!check.allowed) {
        this.sendRawFrame(ws, {
          type: 'error.diegetic',
          code: 'RATE_LIMITED',
          message:
            check.diegeticReason ??
            'The harbor fog thickens; too many travelers press at this threshold at once.',
          retryAfterMs: check.retryAfterMs,
        });
        ws.close(1008, 'Rate limited');
        return;
      }
    }

    ws.on('message', (raw) => {
      void this.handleRawMessage(ws, remoteAddress, raw.toString());
    });

    ws.on('close', () => {
      const state = this.stateBySocket.get(ws);
      this.stateBySocket.delete(ws);
      if (state && this.socketsByPlayerId.get(state.playerId)?.ws === ws) {
        this.socketsByPlayerId.delete(state.playerId);
      }
      this.onConnectionClosed?.(remoteAddress, state?.playerId);
    });
  }

  private async handleRawMessage(
    ws: WebSocket,
    remoteAddress: string,
    rawText: string,
  ): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      this.sendRawFrame(ws, {
        type: 'error.diegetic',
        code: 'INVALID_FRAME',
        message: 'Your words scatter into incoherent static along the mist.',
      });
      return;
    }

    const parsed = parseClientFrame(parsedJson);
    if (!parsed.success) {
      this.sendRawFrame(ws, {
        type: 'error.diegetic',
        code: 'INVALID_FRAME',
        message: 'That utterance cannot be understood by the chronicle.',
      });
      return;
    }

    const frame = parsed.data;

    if (frame.type === 'ping') {
      this.sendRawFrame(ws, {
        type: 'pong',
        ts: frame.ts,
        serverTs: Date.now(),
      });
      return;
    }

    if (frame.type === 'auth.hello') {
      await this.handleAuthHello(ws, remoteAddress, frame);
      return;
    }

    const state = this.stateBySocket.get(ws);
    if (!state) {
      this.sendRawFrame(ws, {
        type: 'error.diegetic',
        code: 'AUTH_FAILED',
        message: 'Speak your name at the threshold before stepping into the chronicle.',
      });
      return;
    }

    if (frame.type === 'chronicle.sync_request' || frame.type === 'hydrate_chronicle') {
      const entries = await this.chronicle.getEntriesForPlayer(
        state.playerId,
        frame.afterCursorId,
        frame.limit,
      );
      const latestCursorId = await this.chronicle.getLatestCursorId(state.playerId);
      if (frame.type === 'hydrate_chronicle') {
        this.sendRawFrame(ws, {
          type: 'hydrate_chronicle',
          entries,
          latestCursorId,
        });
      } else {
        this.sendRawFrame(ws, {
          type: 'chronicle.sync_response',
          entries,
          latestCursorId,
        });
      }
      return;
    }

    if (frame.type === 'action.submit' || frame.type === 'whisper.intent') {
      // Idempotency check against flaky networks / double sends
      if (state.seenMessageIds.has(frame.clientMessageId)) {
        return;
      }
      state.seenMessageIds.add(frame.clientMessageId);
      if (state.seenMessageIds.size > 256) {
        const oldest = state.seenMessageIds.values().next().value;
        if (oldest !== undefined) {
          state.seenMessageIds.delete(oldest);
        }
      }

      if (this.checkMessageAllowed) {
        const rateCheck = await this.checkMessageAllowed(state.playerId, frame.text);
        if (!rateCheck.allowed) {
          this.sendRawFrame(ws, {
            type: 'error.diegetic',
            code: 'RATE_LIMITED',
            message:
              rateCheck.diegeticReason ??
              'Catch your breath a moment before pressing forward again.',
            retryAfterMs: rateCheck.retryAfterMs,
          });
          return;
        }
      }

      const event: InboundChatEvent = {
        transport: this.kind,
        playerId: state.playerId,
        sessionId: state.sessionId,
        clientMessageId: frame.clientMessageId,
        rawText: frame.text,
        timestampMs: Date.now(),
        subLocaleTag: frame.subLocaleTag,
        whisperTargetIds:
          frame.type === 'whisper.intent' ? frame.targetPlayerIds : frame.whisperTargetIds,
      };

      if (this.onInboundHandler) {
        await this.onInboundHandler(event);
      }
    }
  }

  private async handleAuthHello(
    ws: WebSocket,
    remoteAddress: string,
    frame: Extract<ReturnType<typeof parseClientFrame>['data'], { type: 'auth.hello' }>,
  ): Promise<void> {
    let session: AuthWelcomeSession;

    if (this.authenticateFn) {
      const result = await this.authenticateFn({
        token: frame.token,
        inviteKey: frame.inviteKey,
        turnstileToken: frame.turnstileToken,
        playerId: frame.playerId,
        characterName: frame.characterName,
        originHookId: frame.originHookId,
        lastCursorId: frame.lastCursorId,
        remoteAddress,
      });
      if (!result.ok || !result.session) {
        this.sendRawFrame(ws, {
          type: 'error.diegetic',
          code: result.errorCode ?? 'AUTH_FAILED',
          message:
            result.errorMessage ?? 'The gatekeeper studies your seal and bars the iron door.',
        });
        return;
      }
      session = result.session;
    } else {
      const playerId = frame.playerId ?? frame.token ?? `plr_${randomUUID().slice(0, 8)}`;
      session = {
        playerId,
        sessionId: `ses_${randomUUID().slice(0, 12)}`,
        characterName: frame.characterName ?? playerId,
        roomId: 'rm_pier_landing',
        roomSeq: 0,
      };
    }

    const connState: AuthenticatedSocketState = {
      ws,
      playerId: session.playerId,
      sessionId: session.sessionId,
      characterName: session.characterName,
      remoteAddress,
      seenMessageIds: new Set(),
    };

    const previous = this.socketsByPlayerId.get(session.playerId);
    if (previous && previous.ws !== ws) {
      this.stateBySocket.delete(previous.ws);
      try {
        previous.ws.close(1000, 'Superseded by reconnect');
      } catch {
        // Ignore
      }
    }

    this.socketsByPlayerId.set(session.playerId, connState);
    this.stateBySocket.set(ws, connState);

    const lastCursorId = await this.chronicle.getLatestCursorId(session.playerId);
    this.sendRawFrame(ws, {
      type: 'auth.welcome',
      playerId: session.playerId,
      sessionId: session.sessionId,
      characterName: session.characterName,
      roomId: session.roomId,
      roomSeq: session.roomSeq,
      lastCursorId,
      onboardingRequired: session.onboardingRequired,
      originHooks: session.originHooks,
    });

    // If client supplied `lastCursorId` during reconnect (F5), immediately stream missed chronicle entries
    if (frame.lastCursorId !== undefined) {
      const missedEntries = await this.chronicle.getEntriesForPlayer(
        session.playerId,
        frame.lastCursorId,
        100,
      );
      this.sendRawFrame(ws, {
        type: 'chronicle.sync_response',
        entries: missedEntries,
        latestCursorId: lastCursorId,
      });
    }
  }

  private sendRawFrame(ws: WebSocket, frame: ServerFrame): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(frame));
    }
  }
}
