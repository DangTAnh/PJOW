import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClientFrameSchema,
  parseServerFrame,
  type ChronicleEntry,
  type ClientFrame,
  type OriginHook,
  type RoomActorMode,
  type ServerFrame,
} from '@pjow/protocol';
import {
  deriveSessionKey,
  loadLastChronicleId,
  loadPersistedSession,
  loadWitnessedChronicle,
  saveLastChronicleId,
  savePersistedSession,
  saveWitnessedChronicle,
  type ChronicleItem,
} from '../lib/chronicleStorage.js';
import {
  DEFAULT_ORIGIN_HOOKS,
  THRESHOLD_INVITE_PROSE,
  extractInviteKey,
  formatOriginHooksProse,
} from '../lib/onboardingProse.js';

export type ConnectionPhase =
  | 'awaiting_seal'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface UseChronicleSocketOptions {
  wsUrl?: string;
  initialInviteKey?: string;
  initialToken?: string;
  initialPlayerId?: string;
  webSocketFactory?: WebSocketFactory;
  heartbeatIntervalMs?: number;
  reconnectBaseDelayMs?: number;
  maxReconnectDelayMs?: number;
}

export interface ChronicleSocketState {
  phase: ConnectionPhase;
  items: ChronicleItem[];
  lastChronicleId: number;
  locationTitle: string | null;
  characterName: string | null;
  playerId: string | null;
  processingMode: RoomActorMode | null;
  isStreaming: boolean;
  onboardingRequired: boolean;
  originHooks: OriginHook[];
  submitNaturalInput: (rawText: string) => void;
  requestSync: () => void;
}

const WS_OPEN = 1;

function createClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveDefaultWsUrl(): string {
  const envUrl = import.meta.env?.VITE_WS_URL as string | undefined;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  if (typeof window !== 'undefined' && window.location) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }
  return 'ws://localhost:3001/ws';
}

function readInviteFromQuery(): string | undefined {
  if (typeof window === 'undefined' || !window.location?.search) {
    return undefined;
  }
  const params = new URLSearchParams(window.location.search);
  const invite = params.get('invite') ?? params.get('seal') ?? params.get('key');
  return invite && invite.trim().length > 0 ? invite.trim() : undefined;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  return new WebSocket(url);
}

function sortAndDedupeChronicle(items: ChronicleItem[]): ChronicleItem[] {
  const seenKeys = new Set<string>();
  const result: ChronicleItem[] = [];

  for (const item of items) {
    if (item.cursorId !== null) {
      const dedupeKey = `${item.cursorId}:${item.kind}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);
    }
    result.push(item);
  }

  return result;
}

function chronicleEntryToItems(entry: ChronicleEntry): ChronicleItem[] {
  const out: ChronicleItem[] = [];
  if (entry.prose.trim().length > 0) {
    out.push({
      id: `cursor:${entry.cursorId}`,
      cursorId: entry.cursorId,
      roomSeq: entry.roomSeq,
      kind: entry.kind,
      prose: entry.prose,
      playerInputEcho: entry.playerInputEcho,
      createdAtIso: entry.createdAtIso,
    });
  }
  if (entry.privateProse && entry.privateProse.trim().length > 0) {
    out.push({
      id: `cursor:${entry.cursorId}:private`,
      cursorId: entry.cursorId,
      roomSeq: entry.roomSeq,
      kind: 'PRIVATE_CUE',
      prose: entry.privateProse,
      createdAtIso: entry.createdAtIso,
    });
  }
  return out;
}

function mergeHydratedEntries(
  existing: ChronicleItem[],
  incoming: ChronicleEntry[],
): ChronicleItem[] {
  if (incoming.length === 0) {
    return existing;
  }

  const sortedIncoming = [...incoming].sort((a, b) => a.cursorId - b.cursorId);
  const echoedInputs = new Set(
    sortedIncoming
      .map((entry) => entry.playerInputEcho?.trim())
      .filter((text): text is string => Boolean(text)),
  );

  // Drop optimistic PLAYER_ECHO duplicates that are now canonically persisted in hydrated entries
  const filteredExisting = existing.filter((item) => {
    if (item.kind === 'PLAYER_ECHO' && echoedInputs.has(item.prose.trim())) {
      return false;
    }
    return true;
  });

  const existingCursorIds = new Set(
    filteredExisting
      .map((item) => item.cursorId)
      .filter((id): id is number => id !== null),
  );

  const appended: ChronicleItem[] = [];
  for (const entry of sortedIncoming) {
    if (existingCursorIds.has(entry.cursorId)) {
      continue;
    }
    appended.push(...chronicleEntryToItems(entry));
    existingCursorIds.add(entry.cursorId);
  }

  if (appended.length === 0) {
    return filteredExisting;
  }

  // Keep committed entries sorted chronologically by cursorId while leaving active streams/notices at the tail
  const combined = [...filteredExisting, ...appended];
  const committed = combined
    .filter((item) => item.cursorId !== null)
    .sort((a, b) => (a.cursorId ?? 0) - (b.cursorId ?? 0));
  const ephemeral = combined.filter((item) => item.cursorId === null);

  return sortAndDedupeChronicle([...committed, ...ephemeral]);
}

interface InitialBootstrapState {
  inviteKey?: string;
  token?: string;
  playerId?: string;
  characterName?: string;
  locationTitle?: string;
  sessionKey: string;
  lastChronicleId: number;
  items: ChronicleItem[];
  shouldConnect: boolean;
}

function buildInitialBootstrap(options: UseChronicleSocketOptions): InitialBootstrapState {
  const persisted = loadPersistedSession();
  const queryInvite = readInviteFromQuery();
  const inviteKey = options.initialInviteKey ?? queryInvite ?? persisted?.inviteKey;
  const token = options.initialToken ?? persisted?.token;
  const playerId = options.initialPlayerId ?? persisted?.playerId;

  const hasCredential = Boolean(inviteKey || token || playerId);
  const sessionKey = deriveSessionKey({ playerId, inviteKey, token });
  const storedCursor = hasCredential
    ? Math.max(
        loadLastChronicleId(sessionKey),
        persisted && persisted.sessionKey === sessionKey ? persisted.lastChronicleId : 0,
      )
    : 0;
  const witnessed = hasCredential ? loadWitnessedChronicle(sessionKey) : [];

  const items: ChronicleItem[] =
    witnessed.length > 0
      ? witnessed
      : hasCredential
        ? []
        : [
            {
              id: 'threshold:invite',
              cursorId: null,
              roomSeq: null,
              kind: 'ONBOARDING_PROSE',
              prose: THRESHOLD_INVITE_PROSE,
              createdAtIso: new Date().toISOString(),
            },
          ];

  return {
    inviteKey,
    token,
    playerId,
    characterName: persisted?.characterName,
    locationTitle: persisted?.locationTitle,
    sessionKey,
    lastChronicleId: storedCursor,
    items,
    shouldConnect: hasCredential,
  };
}

export function useChronicleSocket(
  options: UseChronicleSocketOptions = {},
): ChronicleSocketState {
  const {
    wsUrl = resolveDefaultWsUrl(),
    webSocketFactory = defaultWebSocketFactory,
    heartbeatIntervalMs = 25_000,
    reconnectBaseDelayMs = 600,
    maxReconnectDelayMs = 12_000,
  } = options;

  const bootstrapRef = useRef<InitialBootstrapState | null>(null);
  if (!bootstrapRef.current) {
    bootstrapRef.current = buildInitialBootstrap(options);
  }
  const initial = bootstrapRef.current;

  const [phase, setPhase] = useState<ConnectionPhase>(
    initial.shouldConnect ? 'connecting' : 'awaiting_seal',
  );
  const [items, setItems] = useState<ChronicleItem[]>(initial.items);
  const [lastChronicleId, setLastChronicleId] = useState<number>(initial.lastChronicleId);
  const [locationTitle, setLocationTitle] = useState<string | null>(
    initial.locationTitle ?? null,
  );
  const [characterName, setCharacterName] = useState<string | null>(
    initial.characterName ?? null,
  );
  const [playerId, setPlayerId] = useState<string | null>(initial.playerId ?? null);
  const [processingMode, setProcessingMode] = useState<RoomActorMode | null>(null);
  const [onboardingRequired, setOnboardingRequired] = useState<boolean>(false);
  const [originHooks, setOriginHooks] = useState<OriginHook[]>([]);

  const credentialsRef = useRef<{
    inviteKey?: string;
    token?: string;
    playerId?: string;
    characterName?: string;
    locationTitle?: string;
    sessionKey: string;
  }>({
    inviteKey: initial.inviteKey,
    token: initial.token,
    playerId: initial.playerId,
    characterName: initial.characterName,
    locationTitle: initial.locationTitle,
    sessionKey: initial.sessionKey,
  });

  const lastChronicleIdRef = useRef<number>(initial.lastChronicleId);
  const wsRef = useRef<WebSocketLike | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const allowReconnectRef = useRef<boolean>(initial.shouldConnect);
  const unmountedRef = useRef<boolean>(false);
  const onboardingShownRef = useRef<boolean>(false);

  const persistCursor = useCallback((nextCursor: number) => {
    if (!Number.isInteger(nextCursor) || nextCursor < 0) {
      return;
    }
    if (nextCursor <= lastChronicleIdRef.current) {
      return;
    }
    lastChronicleIdRef.current = nextCursor;
    setLastChronicleId(nextCursor);
    const creds = credentialsRef.current;
    saveLastChronicleId(creds.sessionKey, nextCursor);
    savePersistedSession({
      sessionKey: creds.sessionKey,
      inviteKey: creds.inviteKey,
      token: creds.token,
      playerId: creds.playerId,
      characterName: creds.characterName,
      locationTitle: creds.locationTitle,
      lastChronicleId: nextCursor,
    });
  }, []);

  // Persist witnessed entries whenever the chronicle updates for an active session
  useEffect(() => {
    if (!allowReconnectRef.current) {
      return;
    }
    saveWitnessedChronicle(credentialsRef.current.sessionKey, items);
  }, [items]);

  const sendFrame = useCallback((frame: ClientFrame): boolean => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WS_OPEN) {
      return false;
    }
    const validated = ClientFrameSchema.parse(frame);
    socket.send(JSON.stringify(validated));
    return true;
  }, []);

  const requestSync = useCallback(() => {
    sendFrame({
      type: 'chronicle.sync_request',
      afterCursorId: lastChronicleIdRef.current,
      limit: 50,
    });
  }, [sendFrame]);

  const handleServerFrame = useCallback(
    (frame: ServerFrame) => {
      switch (frame.type) {
        case 'auth.welcome': {
          const prevSessionKey = credentialsRef.current.sessionKey;
          const nextSessionKey = deriveSessionKey({
            playerId: frame.playerId,
            inviteKey: credentialsRef.current.inviteKey,
            token: credentialsRef.current.token,
          });
          const mergedCursor = Math.max(
            lastChronicleIdRef.current,
            loadLastChronicleId(prevSessionKey),
            loadLastChronicleId(nextSessionKey),
          );
          lastChronicleIdRef.current = mergedCursor;
          setLastChronicleId(mergedCursor);

          credentialsRef.current = {
            ...credentialsRef.current,
            playerId: frame.playerId,
            characterName: frame.characterName,
            sessionKey: nextSessionKey,
          };

          savePersistedSession({
            sessionKey: nextSessionKey,
            inviteKey: credentialsRef.current.inviteKey,
            token: credentialsRef.current.token,
            playerId: frame.playerId,
            characterName: frame.characterName,
            locationTitle: credentialsRef.current.locationTitle,
            lastChronicleId: mergedCursor,
          });

          setPlayerId(frame.playerId);
          setCharacterName(frame.characterName);
          setPhase('connected');
          reconnectAttemptRef.current = 0;

          // Clear the pre-auth threshold invite prompt once connected
          setItems((prev) => prev.filter((item) => item.id !== 'threshold:invite'));

          const needsOnboarding = Boolean(frame.onboardingRequired);
          setOnboardingRequired(needsOnboarding);
          if (needsOnboarding) {
            const hooks =
              frame.originHooks && frame.originHooks.length > 0
                ? frame.originHooks
                : [...DEFAULT_ORIGIN_HOOKS];
            setOriginHooks(hooks);
            if (!onboardingShownRef.current) {
              onboardingShownRef.current = true;
              setItems((prev) => [
                ...prev.filter((item) => item.id !== 'onboarding:hooks'),
                {
                  id: 'onboarding:hooks',
                  cursorId: null,
                  roomSeq: frame.roomSeq,
                  kind: 'ONBOARDING_PROSE',
                  prose: formatOriginHooksProse(hooks),
                  createdAtIso: new Date().toISOString(),
                },
              ]);
            }
          }

          // Incremental Temporal Fog-of-War hydration using our persisted BIGSERIAL cursor
          if (mergedCursor > 0 || frame.lastCursorId > 0) {
            sendFrame({
              type: 'chronicle.sync_request',
              afterCursorId: mergedCursor,
              limit: 50,
            });
          }
          break;
        }

        case 'presence.processing': {
          setProcessingMode(frame.mode);
          break;
        }

        case 'scene.stream.start': {
          setProcessingMode(null);
          setOnboardingRequired(false);
          setItems((prev) => {
            if (prev.some((item) => item.streamId === frame.streamId && item.kind === 'PUBLIC_SCENE')) {
              return prev;
            }
            return [
              ...prev,
              {
                id: `stream:${frame.streamId}`,
                streamId: frame.streamId,
                cursorId: null,
                roomSeq: frame.roomSeq,
                kind: 'PUBLIC_SCENE',
                prose: '',
                isStreaming: true,
                createdAtIso: new Date().toISOString(),
              },
            ];
          });
          break;
        }

        case 'scene.stream.delta':
        case 'public_chunk': {
          setProcessingMode(null);
          setOnboardingRequired(false);
          const roomSeq = frame.roomSeq ?? null;
          setItems((prev) => {
            const idx = prev.findIndex(
              (item) => item.streamId === frame.streamId && item.kind === 'PUBLIC_SCENE',
            );
            if (idx === -1) {
              return [
                ...prev,
                {
                  id: `stream:${frame.streamId}`,
                  streamId: frame.streamId,
                  cursorId: null,
                  roomSeq,
                  kind: 'PUBLIC_SCENE',
                  prose: frame.delta,
                  isStreaming: true,
                  createdAtIso: new Date().toISOString(),
                },
              ];
            }
            const next = [...prev];
            const current = next[idx];
            if (!current) {
              return prev;
            }
            next[idx] = {
              ...current,
              prose: `${current.prose}${frame.delta}`,
              isStreaming: true,
              roomSeq: roomSeq ?? current.roomSeq,
            };
            return next;
          });
          break;
        }

        case 'private_chunk': {
          setProcessingMode(null);
          const privateStreamId = `private:${frame.streamId}:${frame.kind}`;
          setItems((prev) => {
            const idx = prev.findIndex((item) => item.streamId === privateStreamId);
            if (idx === -1) {
              return [
                ...prev,
                {
                  id: `stream:${privateStreamId}`,
                  streamId: privateStreamId,
                  cursorId: frame.cursorId ?? null,
                  roomSeq: frame.roomSeq,
                  kind: frame.kind,
                  prose: frame.delta,
                  isStreaming: true,
                  createdAtIso: new Date().toISOString(),
                },
              ];
            }
            const next = [...prev];
            const current = next[idx];
            if (!current) {
              return prev;
            }
            next[idx] = {
              ...current,
              prose: `${current.prose}${frame.delta}`,
              cursorId: frame.cursorId ?? current.cursorId,
              isStreaming: true,
            };
            return next;
          });
          if (typeof frame.cursorId === 'number') {
            persistCursor(frame.cursorId);
          }
          break;
        }

        case 'scene.stream.end':
        case 'stream_end': {
          setProcessingMode(null);
          const privatePrefix = `private:${frame.streamId}:`;
          setItems((prev) => {
            const updated = prev.map((item) => {
              if (item.streamId === frame.streamId && item.kind === 'PUBLIC_SCENE') {
                return {
                  ...item,
                  id: `cursor:${frame.cursorId}`,
                  cursorId: frame.cursorId,
                  roomSeq: frame.roomSeq ?? item.roomSeq,
                  isStreaming: false,
                };
              }
              if (item.streamId && item.streamId.startsWith(privatePrefix)) {
                return {
                  ...item,
                  isStreaming: false,
                };
              }
              return item;
            });
            return sortAndDedupeChronicle(updated);
          });
          persistCursor(frame.cursorId);
          break;
        }

        case 'cue.private': {
          setProcessingMode(null);
          setItems((prev) => {
            if (prev.some((item) => item.cursorId === frame.cursorId && item.kind === frame.kind)) {
              return prev;
            }
            return [
              ...prev,
              {
                id: `cursor:${frame.cursorId}:${frame.kind}`,
                cursorId: frame.cursorId,
                roomSeq: frame.roomSeq,
                kind: frame.kind,
                prose: frame.prose,
                createdAtIso: new Date().toISOString(),
              },
            ];
          });
          persistCursor(frame.cursorId);
          break;
        }

        case 'room.entry_snapshot': {
          setProcessingMode(null);
          setOnboardingRequired(false);
          setLocationTitle(frame.locationTitle);
          credentialsRef.current.locationTitle = frame.locationTitle;
          setItems((prev) => {
            if (prev.some((item) => item.cursorId === frame.cursorId)) {
              return prev;
            }
            return [
              ...prev,
              {
                id: `cursor:${frame.cursorId}`,
                cursorId: frame.cursorId,
                roomSeq: frame.roomSeq,
                kind: 'ROOM_ENTRY_SNAPSHOT',
                locationTitle: frame.locationTitle,
                prose: frame.prose,
                createdAtIso: new Date().toISOString(),
              },
            ];
          });
          persistCursor(frame.cursorId);
          break;
        }

        case 'chronicle.sync_response':
        case 'hydrate_chronicle': {
          setItems((prev) => mergeHydratedEntries(prev, frame.entries));
          const maxFromEntries = frame.entries.reduce(
            (max, entry) => Math.max(max, entry.cursorId),
            lastChronicleIdRef.current,
          );
          const targetCursor = Math.max(maxFromEntries, frame.latestCursorId ?? 0);
          if (targetCursor > lastChronicleIdRef.current) {
            persistCursor(targetCursor);
          }
          break;
        }

        case 'pong': {
          break;
        }

        case 'error.diegetic': {
          setProcessingMode(null);
          setItems((prev) => [
            ...prev,
            {
              id: `notice:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
              cursorId: null,
              roomSeq: null,
              kind: 'DIEGETIC_NOTICE',
              prose: frame.message,
              createdAtIso: new Date().toISOString(),
            },
          ]);
          if (frame.code === 'AUTH_FAILED') {
            allowReconnectRef.current = false;
            credentialsRef.current.inviteKey = undefined;
            credentialsRef.current.token = undefined;
            setPhase('awaiting_seal');
          }
          break;
        }
      }
    },
    [persistCursor, sendFrame],
  );

  const connect = useCallback(() => {
    if (unmountedRef.current) {
      return;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onerror = null;
      wsRef.current.onclose = null;
      try {
        wsRef.current.close();
      } catch {
        // Ignore close errors
      }
      wsRef.current = null;
    }

    setPhase((prev) => (prev === 'connected' || prev === 'reconnecting' ? 'reconnecting' : 'connecting'));

    let socket: WebSocketLike;
    try {
      socket = webSocketFactory(wsUrl);
    } catch {
      setPhase('disconnected');
      return;
    }

    wsRef.current = socket;

    socket.onopen = () => {
      if (unmountedRef.current) {
        return;
      }
      const creds = credentialsRef.current;
      sendFrame({
        type: 'auth.hello',
        token: creds.token,
        inviteKey: creds.inviteKey,
        playerId: creds.playerId,
        characterName: creds.characterName,
        lastCursorId: lastChronicleIdRef.current,
      });

      if (heartbeatIntervalMs > 0) {
        heartbeatTimerRef.current = setInterval(() => {
          sendFrame({ type: 'ping', ts: Date.now() });
        }, heartbeatIntervalMs);
      }
    };

    socket.onmessage = (event: MessageEvent) => {
      if (unmountedRef.current) {
        return;
      }
      try {
        const raw = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        const parsed = parseServerFrame(raw);
        if (parsed.success) {
          handleServerFrame(parsed.data);
        }
      } catch {
        // Ignore malformed non-JSON payloads
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect backoff cleanly
    };

    socket.onclose = () => {
      if (heartbeatTimerRef.current) {
        clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      if (unmountedRef.current) {
        return;
      }
      if (!allowReconnectRef.current) {
        setPhase((prev) => (prev === 'awaiting_seal' ? 'awaiting_seal' : 'disconnected'));
        return;
      }
      setPhase('reconnecting');
      const attempt = reconnectAttemptRef.current;
      reconnectAttemptRef.current = attempt + 1;
      const delay = Math.min(
        reconnectBaseDelayMs * Math.pow(2, attempt),
        maxReconnectDelayMs,
      );
      reconnectTimerRef.current = setTimeout(() => {
        connect();
      }, delay);
    };
  }, [
    handleServerFrame,
    heartbeatIntervalMs,
    maxReconnectDelayMs,
    reconnectBaseDelayMs,
    sendFrame,
    webSocketFactory,
    wsUrl,
  ]);

  useEffect(() => {
    unmountedRef.current = false;
    if (allowReconnectRef.current) {
      connect();
    }
    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (heartbeatTimerRef.current) {
        clearInterval(heartbeatTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        try {
          wsRef.current.close();
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }
    };
  }, [connect]);

  const submitNaturalInput = useCallback(
    (rawText: string) => {
      const cleaned = rawText.trim().slice(0, 400);
      if (!cleaned) {
        return;
      }

      // Pure-chat diegetic invite seal entry when awaiting alpha access
      if (phase === 'awaiting_seal') {
        const extractedKey = extractInviteKey(cleaned);
        if (!extractedKey) {
          return;
        }
        const nextKey = deriveSessionKey({ inviteKey: extractedKey });
        const restoredCursor = loadLastChronicleId(nextKey);
        const restoredItems = loadWitnessedChronicle(nextKey);

        credentialsRef.current = {
          ...credentialsRef.current,
          inviteKey: extractedKey,
          sessionKey: nextKey,
        };
        lastChronicleIdRef.current = restoredCursor;
        setLastChronicleId(restoredCursor);
        savePersistedSession({
          sessionKey: nextKey,
          inviteKey: extractedKey,
          lastChronicleId: restoredCursor,
        });

        setItems((prev) => [
          ...(restoredItems.length > 0 ? restoredItems : prev),
          {
            id: `echo:${Date.now()}`,
            cursorId: null,
            roomSeq: null,
            kind: 'PLAYER_ECHO',
            prose: cleaned,
            createdAtIso: new Date().toISOString(),
          },
        ]);

        allowReconnectRef.current = true;
        reconnectAttemptRef.current = 0;
        connect();
        return;
      }

      // Natural-language chronicle action (zero slash commands, zero buttons)
      setItems((prev) => [
        ...prev,
        {
          id: `echo:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
          cursorId: null,
          roomSeq: null,
          kind: 'PLAYER_ECHO',
          prose: cleaned,
          createdAtIso: new Date().toISOString(),
        },
      ]);

      const sent = sendFrame({
        type: 'action.submit',
        clientMessageId: createClientMessageId(),
        text: cleaned,
      });

      if (!sent) {
        setItems((prev) => [
          ...prev,
          {
            id: `notice:offline:${Date.now()}`,
            cursorId: null,
            roomSeq: null,
            kind: 'DIEGETIC_NOTICE',
            prose:
              'The ink hesitates while the line to Valdris March mends itself. Speak again once the lantern steadies.',
            createdAtIso: new Date().toISOString(),
          },
        ]);
      }
    },
    [connect, phase, sendFrame],
  );

  const isStreaming = items.some((item) => item.isStreaming);

  return {
    phase,
    items,
    lastChronicleId,
    locationTitle,
    characterName,
    playerId,
    processingMode,
    isStreaming,
    onboardingRequired,
    originHooks,
    submitNaturalInput,
    requestSync,
  };
}
