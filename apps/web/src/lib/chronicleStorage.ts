import type { ChronicleEntryKind } from '@pjow/protocol';

export type ChronicleDisplayKind =
  | ChronicleEntryKind
  | 'PLAYER_ECHO'
  | 'DIEGETIC_NOTICE'
  | 'ONBOARDING_PROSE';

export interface ChronicleItem {
  id: string;
  cursorId: number | null;
  roomSeq: number | null;
  kind: ChronicleDisplayKind;
  prose: string;
  locationTitle?: string;
  playerInputEcho?: string | null;
  isStreaming?: boolean;
  streamId?: string;
  createdAtIso: string;
}

export interface PersistedPlayerSession {
  sessionKey: string;
  inviteKey?: string;
  token?: string;
  playerId?: string;
  characterName?: string;
  locationTitle?: string;
  lastChronicleId: number;
}

const SESSION_META_KEY = 'pjow:chronicle:session:v1';
const CURSOR_KEY_PREFIX = 'pjow:chronicle:cursor:v1:';
const WITNESSED_KEY_PREFIX = 'pjow:chronicle:witnessed:v1:';
const MAX_CACHED_WITNESSED_ITEMS = 200;

function safeGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Ignore quota or privacy-mode storage errors
  }
}

function safeRemove(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function getBrowserStorages(): { session?: Storage; local?: Storage } {
  if (typeof window === 'undefined') {
    return {};
  }
  return {
    session: window.sessionStorage,
    local: window.localStorage,
  };
}

export function deriveSessionKey(params: {
  playerId?: string;
  inviteKey?: string;
  token?: string;
}): string {
  if (params.playerId && params.playerId.trim().length > 0) {
    return `player:${params.playerId.trim()}`;
  }
  if (params.inviteKey && params.inviteKey.trim().length > 0) {
    return `invite:${params.inviteKey.trim().toLowerCase()}`;
  }
  if (params.token && params.token.trim().length > 0) {
    return `token:${params.token.trim().slice(0, 24)}`;
  }
  return 'default';
}

export function loadPersistedSession(): PersistedPlayerSession | null {
  const { session, local } = getBrowserStorages();
  const raw = safeGet(session, SESSION_META_KEY) ?? safeGet(local, SESSION_META_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerSession>;
    const sessionKey =
      typeof parsed.sessionKey === 'string' && parsed.sessionKey.length > 0
        ? parsed.sessionKey
        : deriveSessionKey(parsed);
    const cursorFromKey = loadLastChronicleId(sessionKey);
    const cursorFromMeta =
      typeof parsed.lastChronicleId === 'number' &&
      Number.isInteger(parsed.lastChronicleId) &&
      parsed.lastChronicleId >= 0
        ? parsed.lastChronicleId
        : 0;
    return {
      sessionKey,
      inviteKey: typeof parsed.inviteKey === 'string' ? parsed.inviteKey : undefined,
      token: typeof parsed.token === 'string' ? parsed.token : undefined,
      playerId: typeof parsed.playerId === 'string' ? parsed.playerId : undefined,
      characterName: typeof parsed.characterName === 'string' ? parsed.characterName : undefined,
      locationTitle: typeof parsed.locationTitle === 'string' ? parsed.locationTitle : undefined,
      lastChronicleId: Math.max(cursorFromMeta, cursorFromKey),
    };
  } catch {
    return null;
  }
}

export function savePersistedSession(sessionData: PersistedPlayerSession): void {
  const { session, local } = getBrowserStorages();
  const serialized = JSON.stringify(sessionData);
  safeSet(session, SESSION_META_KEY, serialized);
  safeSet(local, SESSION_META_KEY, serialized);
  saveLastChronicleId(sessionData.sessionKey, sessionData.lastChronicleId);
}

export function loadLastChronicleId(sessionKey: string): number {
  const { session, local } = getBrowserStorages();
  const storageKey = `${CURSOR_KEY_PREFIX}${sessionKey}`;
  const rawSession = safeGet(session, storageKey);
  const rawLocal = safeGet(local, storageKey);
  const sessionVal = rawSession !== null ? Number.parseInt(rawSession, 10) : 0;
  const localVal = rawLocal !== null ? Number.parseInt(rawLocal, 10) : 0;
  const validSession = Number.isInteger(sessionVal) && sessionVal >= 0 ? sessionVal : 0;
  const validLocal = Number.isInteger(localVal) && localVal >= 0 ? localVal : 0;
  return Math.max(validSession, validLocal);
}

export function saveLastChronicleId(sessionKey: string, cursorId: number): void {
  if (!Number.isInteger(cursorId) || cursorId < 0) {
    return;
  }
  const { session, local } = getBrowserStorages();
  const storageKey = `${CURSOR_KEY_PREFIX}${sessionKey}`;
  const next = Math.max(loadLastChronicleId(sessionKey), cursorId);
  const serialized = String(next);
  safeSet(session, storageKey, serialized);
  safeSet(local, storageKey, serialized);
}

export function loadWitnessedChronicle(sessionKey: string): ChronicleItem[] {
  const { session, local } = getBrowserStorages();
  const storageKey = `${WITNESSED_KEY_PREFIX}${sessionKey}`;
  const raw = safeGet(session, storageKey) ?? safeGet(local, storageKey);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is ChronicleItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ChronicleItem).id === 'string' &&
        typeof (item as ChronicleItem).prose === 'string' &&
        typeof (item as ChronicleItem).kind === 'string',
    );
  } catch {
    return [];
  }
}

export function saveWitnessedChronicle(sessionKey: string, items: ChronicleItem[]): void {
  const { session, local } = getBrowserStorages();
  const storageKey = `${WITNESSED_KEY_PREFIX}${sessionKey}`;
  const committed = items
    .filter((item) => !item.isStreaming && item.kind !== 'DIEGETIC_NOTICE')
    .slice(-MAX_CACHED_WITNESSED_ITEMS);
  const serialized = JSON.stringify(committed);
  safeSet(session, storageKey, serialized);
  safeSet(local, storageKey, serialized);
}

export function clearPersistedSession(sessionKey?: string): void {
  const { session, local } = getBrowserStorages();
  safeRemove(session, SESSION_META_KEY);
  safeRemove(local, SESSION_META_KEY);
  if (sessionKey) {
    safeRemove(session, `${CURSOR_KEY_PREFIX}${sessionKey}`);
    safeRemove(local, `${CURSOR_KEY_PREFIX}${sessionKey}`);
    safeRemove(session, `${WITNESSED_KEY_PREFIX}${sessionKey}`);
    safeRemove(local, `${WITNESSED_KEY_PREFIX}${sessionKey}`);
  }
}
