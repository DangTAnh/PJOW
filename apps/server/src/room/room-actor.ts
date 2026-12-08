import { randomUUID } from 'node:crypto';
import type {
  MutabilityZone,
  QueuedPlayerAction,
  RoomActorMode,
  RoomEntrySnapshot,
  RoomOccupantState,
} from '@pjow/protocol';
import {
  buildCrossRoomHazardIntercept,
  buildRoomEntrySnapshot,
  type RoomNpcPresence,
  type RoomPhysicalState,
} from './room-entry-snapshot.js';

export type RoomActorLifecycleState =
  | 'IDLE'
  | 'COLLECTING_WINDOW'
  | 'TACTICAL_ROUND'
  | 'ADJUDICATING'
  | 'COMMITTING_DB'
  | 'STREAMING_FANOUT';

export interface CommittedTickBatch {
  tickBatchId: string;
  roomId: string;
  roomEpoch: number;
  roomSeq: number;
  mode: RoomActorMode;
  actions: QueuedPlayerAction[];
  /** Present player IDs whose `joinedSeq <= roomSeq` at commit time (Fog of War). */
  presentPlayerIds: string[];
  batchWaitMs: number;
  earlyFlushed: boolean;
  crowdDowngradedToLocalChat: boolean;
}

export interface BatchExecutionResult {
  /** If true, increments `roomEpoch` because physical room state mutated. */
  mutatedPhysicalState?: boolean;
  /** Updated ambient flags to merge into room state on commit. */
  ambientFlagUpdates?: Record<string, boolean | string | number>;
  /** Set true to simulate a PostgreSQL CAS epoch conflict (triggers 1 automatic retry). */
  epochConflict?: boolean;
}

export type BatchExecutor = (
  batch: CommittedTickBatch,
  attempt: number,
) => Promise<BatchExecutionResult | void>;

export interface PlayerEnterOptions {
  subLocaleTag?: string;
  displayName?: string;
  isStealthed?: boolean;
  recipientTags?: readonly string[];
  /** Last room epoch the player perceived before attempting entry (cross-room guard). */
  seenRoomEpoch?: number;
  /** True on deliberate retry after seeing the threshold hazard (applies D8 directly). */
  acknowledgeHazard?: boolean;
}

export interface PlayerEnterResult {
  joinedSeq: number;
  roomEpoch: number;
  interceptedByHazard: boolean;
  hazardInterceptProse?: string;
  entrySnapshot?: RoomEntrySnapshot;
  entrySnapshotProse?: string;
}

export interface WhisperScopeResolution {
  subLocaleTag: string;
  whisperRecipientIds: string[];
  /** Outsiders in a different sub-locale with keen perception who only notice whispering silhouettes. */
  vagueObserverIds: string[];
  /** Outsiders who receive strictly ZERO whisper bytes. */
  silentExcludedIds: string[];
}

export interface RoomActor {
  readonly roomId: string;
  readonly mutabilityZone: MutabilityZone;
  getEpoch(): number;
  getSeq(): number;
  getMode(): RoomActorMode;
  getState(): RoomActorLifecycleState;
  getOccupant(playerId: string): RoomOccupantState | undefined;
  getPresentPlayerIdsAtSeq(eventSeq: number): string[];
  enqueueAction(action: QueuedPlayerAction): Promise<void>;
  notifyPlayerEntered(playerId: string, options?: PlayerEnterOptions): Promise<PlayerEnterResult>;
  notifyPlayerLeft(playerId: string): Promise<void>;
  triggerTacticalRound(participantIds: string[], durationMs?: number): void;
  shutdownAndFlush(): Promise<void>;
}

export interface AdaptiveRoomActorConfig {
  roomId: string;
  slug?: string;
  locationTitle: string;
  mutabilityZone: MutabilityZone;
  ambientManaDensity?: number;
  baseSkinRef?: string;
  baseSensoryProse: string;
  ambientFlags?: Record<string, boolean | string | number>;
  visibleProps?: string[];
  visibleNpcs?: RoomNpcPresence[];
  initialEpoch?: number;
  initialRoomSeq?: number;
  /** Adaptive batch window for multi-player rooms (Spec 2,500–4,000ms, default 3,000ms). */
  adaptiveBatchWindowMs?: number;
  /** Default simultaneous commit window for tactical rounds (Spec 10,000–15,000ms, default 12,000ms). */
  tacticalRoundWindowMs?: number;
  /** Active recency window for counting multi-player presence (Spec 90s). */
  activeRecencyWindowMs?: number;
  /** Crowd protection threshold in CORE_HUB (Spec >15 players). */
  coreHubCrowdThreshold?: number;
  now?: () => number;
  onBatchCommit: BatchExecutor;
  onCrowdLocalChat?: (action: QueuedPlayerAction, recipientIds: string[]) => Promise<void>;
}

const DEFAULT_ADAPTIVE_WINDOW_MS = 3000;
const MIN_ADAPTIVE_WINDOW_MS = 2500;
const MAX_ADAPTIVE_WINDOW_MS = 4000;
const DEFAULT_TACTICAL_WINDOW_MS = 12000;
const MIN_TACTICAL_WINDOW_MS = 10000;
const MAX_TACTICAL_WINDOW_MS = 15000;
const DEFAULT_ACTIVE_RECENCY_MS = 90_000;
const DEFAULT_CROWD_THRESHOLD = 15;

/**
 * Adaptive `RoomActor` Concurrency Engine (Spec 03 §3 & D9).
 *
 * Automatically transitions across:
 * 1. `SOLO_FIFO`: 0ms batch wait when <= 1 active occupant.
 * 2. `ADAPTIVE_BATCH`: 2.5–4.0s configurable window with Early-Flush when all
 *    active occupants have submitted, plus CORE_HUB crowd protection (>15 active).
 * 3. `TACTICAL_ROUND`: 10–15s simultaneous-reveal hidden-intent window for sieges / PvP.
 *
 * Maintains monotonic `roomSeq` (Temporal Fog of War) and `roomEpoch` (cross-room
 * stale-perception & CAS mutation guard).
 */
export class AdaptiveRoomActor implements RoomActor {
  readonly roomId: string;
  readonly mutabilityZone: MutabilityZone;

  private readonly slug: string;
  private readonly locationTitle: string;
  private readonly ambientManaDensity: number;
  private readonly baseSkinRef: string;
  private readonly baseSensoryProse: string;
  private readonly ambientFlags: Record<string, boolean | string | number>;
  private readonly visibleProps: string[];
  private readonly visibleNpcs: RoomNpcPresence[];
  private readonly adaptiveBatchWindowMs: number;
  private readonly tacticalRoundWindowMs: number;
  private readonly activeRecencyWindowMs: number;
  private readonly coreHubCrowdThreshold: number;
  private readonly now: () => number;
  private readonly onBatchCommit: BatchExecutor;
  private readonly onCrowdLocalChat?: (
    action: QueuedPlayerAction,
    recipientIds: string[],
  ) => Promise<void>;

  private roomEpoch: number;
  private roomSeq: number;
  private state: RoomActorLifecycleState = 'IDLE';

  private readonly occupants = new Map<string, RoomOccupantState>();
  private readonly occupantNames = new Map<string, string>();
  private readonly occupantTags = new Map<string, readonly string[]>();

  private pendingQueue: QueuedPlayerAction[] = [];
  private windowOpenedAtMs: number | null = null;
  private batchTimer: ReturnType<typeof setTimeout> | null = null;

  private tacticalParticipants = new Set<string>();
  private tacticalRoundActive = false;

  private flushPromise: Promise<void> | null = null;
  private isShuttingDown = false;

  constructor(config: AdaptiveRoomActorConfig) {
    this.roomId = config.roomId;
    this.slug = config.slug ?? config.roomId;
    this.locationTitle = config.locationTitle;
    this.mutabilityZone = config.mutabilityZone;
    this.ambientManaDensity = config.ambientManaDensity ?? 10.0;
    this.baseSkinRef = config.baseSkinRef ?? this.slug;
    this.baseSensoryProse = config.baseSensoryProse;
    this.ambientFlags = { ...(config.ambientFlags ?? {}) };
    this.visibleProps = [...(config.visibleProps ?? [])];
    this.visibleNpcs = [...(config.visibleNpcs ?? [])];

    this.roomEpoch = config.initialEpoch ?? 1;
    this.roomSeq = config.initialRoomSeq ?? 0;

    // Allow sub-second override in fast unit tests if explicitly passed, else clamp spec bounds.
    this.adaptiveBatchWindowMs =
      config.adaptiveBatchWindowMs !== undefined
        ? config.adaptiveBatchWindowMs
        : Math.min(
            MAX_ADAPTIVE_WINDOW_MS,
            Math.max(MIN_ADAPTIVE_WINDOW_MS, DEFAULT_ADAPTIVE_WINDOW_MS),
          );
    this.tacticalRoundWindowMs =
      config.tacticalRoundWindowMs !== undefined
        ? config.tacticalRoundWindowMs
        : Math.min(
            MAX_TACTICAL_WINDOW_MS,
            Math.max(MIN_TACTICAL_WINDOW_MS, DEFAULT_TACTICAL_WINDOW_MS),
          );
    this.activeRecencyWindowMs = config.activeRecencyWindowMs ?? DEFAULT_ACTIVE_RECENCY_MS;
    this.coreHubCrowdThreshold = config.coreHubCrowdThreshold ?? DEFAULT_CROWD_THRESHOLD;
    this.now = config.now ?? (() => Date.now());
    this.onBatchCommit = config.onBatchCommit;
    this.onCrowdLocalChat = config.onCrowdLocalChat;
  }

  getEpoch(): number {
    return this.roomEpoch;
  }

  getSeq(): number {
    return this.roomSeq;
  }

  getState(): RoomActorLifecycleState {
    return this.state;
  }

  getOccupant(playerId: string): RoomOccupantState | undefined {
    const state = this.occupants.get(playerId);
    return state ? { ...state } : undefined;
  }

  getActiveOccupantIds(): string[] {
    const cutoff = this.now() - this.activeRecencyWindowMs;
    const active: string[] = [];
    for (const occ of this.occupants.values()) {
      if (occ.lastActiveAtMs >= cutoff) {
        active.push(occ.playerId);
      }
    }
    return active;
  }

  getMode(): RoomActorMode {
    if (this.tacticalRoundActive) {
      return 'TACTICAL_ROUND';
    }
    const activeCount = this.getActiveOccupantIds().length;
    return activeCount <= 1 ? 'SOLO_FIFO' : 'ADAPTIVE_BATCH';
  }

  /**
   * Returns all currently occupied player IDs who were already present at `eventSeq`
   * (`joinedSeq <= eventSeq`). Late joiners (`joinedSeq > eventSeq`) are strictly excluded.
   */
  getPresentPlayerIdsAtSeq(eventSeq: number): string[] {
    const present: string[] = [];
    for (const occupant of this.occupants.values()) {
      if (occupant.joinedSeq <= eventSeq) {
        present.push(occupant.playerId);
      }
    }
    return present;
  }

  getPhysicalState(): RoomPhysicalState {
    return {
      roomNodeId: this.roomId,
      slug: this.slug,
      locationTitle: this.locationTitle,
      mutabilityZone: this.mutabilityZone,
      ambientManaDensity: this.ambientManaDensity,
      baseSkinRef: this.baseSkinRef,
      baseSensoryProse: this.baseSensoryProse,
      ambientFlags: { ...this.ambientFlags },
      visibleProps: [...this.visibleProps],
      visibleNpcs: [...this.visibleNpcs],
      occupants: this.occupants,
      occupantNames: this.occupantNames,
    };
  }

  /** Mutates room ambient flags directly and increments `roomEpoch`. */
  applyAmbientFlagMutation(flags: Record<string, boolean | string | number>): number {
    Object.assign(this.ambientFlags, flags);
    this.roomEpoch += 1;
    return this.roomEpoch;
  }

  updatePlayerSubLocale(playerId: string, subLocaleTag: string): void {
    const occ = this.occupants.get(playerId);
    if (occ) {
      occ.subLocaleTag = subLocaleTag;
      occ.lastActiveAtMs = this.now();
    }
  }

  /**
   * Enforces Sub-Room / Whisper / Line-of-Sight Scoping via `players.sub_locale_tag`
   * (Spec 03 §4.4, EVAL-11).
   */
  resolveWhisperScope(params: {
    senderPlayerId: string;
    targetPlayerIds: string[];
    overrideSubLocaleTag?: string;
  }): WhisperScopeResolution {
    const sender = this.occupants.get(params.senderPlayerId);
    const subLocaleTag = params.overrideSubLocaleTag ?? sender?.subLocaleTag ?? 'center_hall';
    const targetSet = new Set(params.targetPlayerIds);
    targetSet.add(params.senderPlayerId);

    const whisperRecipientIds: string[] = [];
    const vagueObserverIds: string[] = [];
    const silentExcludedIds: string[] = [];

    for (const occupant of this.occupants.values()) {
      if (targetSet.has(occupant.playerId) && occupant.subLocaleTag === subLocaleTag) {
        whisperRecipientIds.push(occupant.playerId);
        continue;
      }

      if (occupant.subLocaleTag !== subLocaleTag) {
        const tags = this.occupantTags.get(occupant.playerId) ?? [];
        if (tags.includes('keen_hearing') || tags.includes('mana_attuned_sight')) {
          vagueObserverIds.push(occupant.playerId);
        } else {
          silentExcludedIds.push(occupant.playerId);
        }
      } else {
        // Same sub-locale but not addressed target: still excluded from direct whisper text.
        const tags = this.occupantTags.get(occupant.playerId) ?? [];
        if (tags.includes('keen_hearing')) {
          vagueObserverIds.push(occupant.playerId);
        } else {
          silentExcludedIds.push(occupant.playerId);
        }
      }
    }

    return {
      subLocaleTag,
      whisperRecipientIds,
      vagueObserverIds,
      silentExcludedIds,
    };
  }

  async notifyPlayerEntered(
    playerId: string,
    options: PlayerEnterOptions = {},
  ): Promise<PlayerEnterResult> {
    const physicalState = this.getPhysicalState();

    // Cross-room stale-perception guard (Spec 03 §3.4): if room mutated after player's
    // observed epoch and a severe hazard erupted, intercept at threshold diegetically.
    // On deliberate retry (`acknowledgeHazard: true`), allow entry with ruthless D8 consequences.
    if (
      options.seenRoomEpoch !== undefined &&
      options.seenRoomEpoch < this.roomEpoch &&
      !options.acknowledgeHazard
    ) {
      const hazardInterceptProse = buildCrossRoomHazardIntercept({
        room: physicalState,
        playerId,
      });
      if (hazardInterceptProse) {
        return {
          joinedSeq: this.roomSeq,
          roomEpoch: this.roomEpoch,
          interceptedByHazard: true,
          hazardInterceptProse,
        };
      }
    }

    // Bind player entry to a strictly newer monotonic room_seq so `joinedSeq > priorEventSeq`
    // guarantees ZERO historical messages or prior private cues ever reach this player.
    this.roomSeq += 1;
    const joinedSeq = this.roomSeq;
    const subLocaleTag = options.subLocaleTag ?? 'center_hall';

    this.occupants.set(playerId, {
      playerId,
      joinedSeq,
      subLocaleTag,
      isStealthed: options.isStealthed ?? false,
      lastActiveAtMs: this.now(),
    });
    if (options.displayName) {
      this.occupantNames.set(playerId, options.displayName);
    }
    if (options.recipientTags) {
      this.occupantTags.set(playerId, [...options.recipientTags]);
    }

    const snapshot = buildRoomEntrySnapshot({
      room: this.getPhysicalState(),
      recipientPlayerId: playerId,
      entrySeq: joinedSeq,
      recipientTags: options.recipientTags,
    });

    return {
      joinedSeq,
      roomEpoch: this.roomEpoch,
      interceptedByHazard: false,
      entrySnapshot: snapshot,
      entrySnapshotProse: snapshot.renderedEntryProse,
    };
  }

  async notifyPlayerLeft(playerId: string): Promise<void> {
    this.occupants.delete(playerId);
    this.occupantNames.delete(playerId);
    this.occupantTags.delete(playerId);
    this.tacticalParticipants.delete(playerId);

    // If waiting in ADAPTIVE_BATCH and remaining active occupants have all submitted, early-flush.
    if (this.state === 'COLLECTING_WINDOW' && this.pendingQueue.length > 0) {
      this.checkAdaptiveEarlyFlush();
    }
  }

  triggerTacticalRound(participantIds: string[], durationMs?: number): void {
    this.clearBatchTimer();
    this.tacticalRoundActive = true;
    this.tacticalParticipants = new Set(participantIds);
    this.state = 'TACTICAL_ROUND';
    this.windowOpenedAtMs = this.now();

    const windowMs = durationMs ?? this.tacticalRoundWindowMs;
    this.batchTimer = setTimeout(() => {
      void this.flushPendingBatch(false);
    }, windowMs);
  }

  async enqueueAction(action: QueuedPlayerAction): Promise<void> {
    if (this.isShuttingDown) {
      throw new Error(`RoomActor ${this.roomId} is shutting down`);
    }

    const nowMs = this.now();
    const existing = this.occupants.get(action.playerId);
    if (existing) {
      existing.lastActiveAtMs = nowMs;
      if (action.subLocaleTag) {
        existing.subLocaleTag = action.subLocaleTag;
      }
    } else {
      // Auto-register occupant at current roomSeq if not already joined
      this.occupants.set(action.playerId, {
        playerId: action.playerId,
        joinedSeq: this.roomSeq,
        subLocaleTag: action.subLocaleTag ?? 'center_hall',
        isStealthed: false,
        lastActiveAtMs: nowMs,
      });
    }

    // Crowd Protection in CORE_HUB (>15 active occupants): downgrade casual local chat to Lane A ($0)
    const activeIds = this.getActiveOccupantIds();
    if (
      !this.tacticalRoundActive &&
      this.mutabilityZone === 'CORE_HUB' &&
      activeIds.length > this.coreHubCrowdThreshold &&
      isCasualLocalChat(action.rawText)
    ) {
      const senderLocale = this.occupants.get(action.playerId)?.subLocaleTag ?? 'center_hall';
      const localeRecipients = [...this.occupants.values()]
        .filter((occ) => occ.subLocaleTag === senderLocale)
        .map((occ) => occ.playerId);
      if (this.onCrowdLocalChat) {
        await this.onCrowdLocalChat(action, localeRecipients);
      }
      return;
    }

    const mode = this.getMode();

    // Mode 1: SOLO_FIFO -> 0ms batch wait!
    if (mode === 'SOLO_FIFO') {
      this.pendingQueue.push(action);
      this.windowOpenedAtMs = nowMs;
      await this.flushPendingBatch(true);
      return;
    }

    // Mode 3: TACTICAL_ROUND -> Hold hidden intents until all combatants lock in or timer expires
    if (mode === 'TACTICAL_ROUND') {
      this.pendingQueue.push({ ...action, isHiddenIntent: true });
      const submittedIds = new Set(this.pendingQueue.map((a) => a.playerId));
      const allCombatantsLocked =
        this.tacticalParticipants.size > 0 &&
        [...this.tacticalParticipants].every((id) => submittedIds.has(id));
      if (allCombatantsLocked) {
        await this.flushPendingBatch(true);
      }
      return;
    }

    // Mode 2: ADAPTIVE_BATCH (2.5-4.0s window with Early-Flush)
    this.pendingQueue.push(action);
    if (this.state === 'IDLE') {
      this.state = 'COLLECTING_WINDOW';
      this.windowOpenedAtMs = nowMs;
      this.batchTimer = setTimeout(() => {
        void this.flushPendingBatch(false);
      }, this.adaptiveBatchWindowMs);
    }

    this.checkAdaptiveEarlyFlush();
  }

  /** Forces an immediate flush of any buffered actions (useful for shutdown or deterministic tests). */
  async flushNow(): Promise<void> {
    if (this.pendingQueue.length > 0) {
      await this.flushPendingBatch(true);
    } else if (this.flushPromise) {
      await this.flushPromise;
    }
  }

  async shutdownAndFlush(): Promise<void> {
    this.isShuttingDown = true;
    this.clearBatchTimer();
    if (this.pendingQueue.length > 0) {
      await this.flushPendingBatch(true);
    }
    if (this.flushPromise) {
      await this.flushPromise;
    }
    this.tacticalRoundActive = false;
    this.tacticalParticipants.clear();
    this.state = 'IDLE';
  }

  private checkAdaptiveEarlyFlush(): void {
    const activeIds = this.getActiveOccupantIds();
    if (activeIds.length < 2) {
      return;
    }
    const submittedIds = new Set(this.pendingQueue.map((a) => a.playerId));
    const allActiveSubmitted = activeIds.every((id) => submittedIds.has(id));
    if (allActiveSubmitted) {
      void this.flushPendingBatch(true);
    }
  }

  private clearBatchTimer(): void {
    if (this.batchTimer !== null) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
  }

  private async flushPendingBatch(earlyFlushed: boolean): Promise<void> {
    // Serialize flushes per RoomActor so roomSeq & roomEpoch stay strictly monotonic.
    if (this.flushPromise) {
      await this.flushPromise;
      if (this.pendingQueue.length === 0) {
        return;
      }
    }

    const run = this.executeFlush(earlyFlushed);
    this.flushPromise = run;
    try {
      await run;
    } finally {
      if (this.flushPromise === run) {
        this.flushPromise = null;
      }
    }
  }

  private async executeFlush(earlyFlushed: boolean): Promise<void> {
    this.clearBatchTimer();
    if (this.pendingQueue.length === 0) {
      if (this.tacticalRoundActive) {
        this.tacticalRoundActive = false;
        this.tacticalParticipants.clear();
      }
      this.state = 'IDLE';
      return;
    }

    const mode = this.getMode();
    const actions = this.pendingQueue.splice(0, this.pendingQueue.length);
    const openedAt = this.windowOpenedAtMs ?? this.now();
    const batchWaitMs = mode === 'SOLO_FIFO' ? 0 : Math.max(0, this.now() - openedAt);
    this.windowOpenedAtMs = null;

    if (this.tacticalRoundActive) {
      this.tacticalRoundActive = false;
      this.tacticalParticipants.clear();
    }

    // Reserve next monotonic roomSeq for this committed batch
    const targetSeq = this.roomSeq + 1;
    const presentPlayerIds = this.getPresentPlayerIdsAtSeq(targetSeq);
    const tickBatchId = randomUUID();

    // Spec 03 §3.2: ADJUDICATING -> COMMITTING_DB (retry once on CAS conflict) -> STREAMING_FANOUT -> IDLE
    let committed = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      this.state = 'ADJUDICATING';
      const batch: CommittedTickBatch = {
        tickBatchId,
        roomId: this.roomId,
        roomEpoch: this.roomEpoch,
        roomSeq: targetSeq,
        mode,
        actions,
        presentPlayerIds,
        batchWaitMs,
        earlyFlushed,
        crowdDowngradedToLocalChat: false,
      };

      this.state = 'COMMITTING_DB';
      const result = await this.onBatchCommit(batch, attempt);
      if (result?.epochConflict && attempt === 1) {
        // Fresh epoch observed; retry adjudication once per state diagram
        this.roomEpoch += 1;
        continue;
      }

      if (result?.ambientFlagUpdates) {
        Object.assign(this.ambientFlags, result.ambientFlagUpdates);
      }
      if (result?.mutatedPhysicalState || result?.ambientFlagUpdates) {
        this.roomEpoch += 1;
      }
      this.roomSeq = targetSeq;
      this.state = 'STREAMING_FANOUT';
      committed = true;
      break;
    }

    if (!committed) {
      this.roomSeq = targetSeq;
    }

    this.state = 'IDLE';

    // If new actions arrived while adjudicating, schedule them cleanly
    if (this.pendingQueue.length > 0 && !this.isShuttingDown) {
      if (this.getMode() === 'SOLO_FIFO') {
        await this.executeFlush(true);
      } else {
        this.state = 'COLLECTING_WINDOW';
        this.windowOpenedAtMs = this.now();
        this.batchTimer = setTimeout(() => {
          void this.flushPendingBatch(false);
        }, this.adaptiveBatchWindowMs);
      }
    }
  }
}

function isCasualLocalChat(rawText: string): boolean {
  const trimmed = rawText.trim().toLowerCase();
  if (trimmed.length === 0) {
    return true;
  }
  const combatOrWorldKeywords =
    /\b(attack|stab|slash|burn|fire|cast|mana|ignite|kick|steal|kill|poison|jump|vault|open|break|summon|climb|shoot|draw|sword|dagger|torch|lantern)\b|tấn công|đốt|chém|đâm|giết|nhảy|độc|xả mana|rút kiếm|đá văng/i;
  if (combatOrWorldKeywords.test(trimmed)) {
    return false;
  }
  return /^(?:say|tell|greet|nod|laugh|chuckle|smile|wave|"|'|nói|chào|cười)/i.test(trimmed);
}
