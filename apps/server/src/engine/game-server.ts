import { randomUUID } from 'node:crypto';
import type { LlmUsageRecord, MutabilityZone } from '@pjow/protocol';
import { SEED_DATA } from '../../db/seed-data.js';
import {
  InMemoryChronicleRepository,
  type ChronicleRepository,
} from '../chronicle/repository.js';
import { StudioSpendCircuitBreaker } from '../economics/spend-circuit-breaker.js';
import {
  InMemoryTokenBucketLimiter,
  type TokenBucketLimiter,
} from '../economics/token-bucket.js';
import {
  InMemoryUsageLedger,
  type UsageLedgerRepository,
} from '../economics/usage-ledger.js';
import { DeterministicDarkFantasyLlmClient } from '../llm/mock-llm-client.js';
import type { CacheSegment, LlmClient } from '../llm/types.js';
import {
  DARK_FANTASY_ORIGIN_HOOKS,
  extractOnboardingProfileFromNaturalInput,
  renderOpeningOnboardingProse,
} from '../onboarding/diegetic-onboarding.js';
import { AdaptiveRoomActor, type CommittedTickBatch } from '../room/room-actor.js';
import {
  InviteKeyValidator,
  WssConnectionRateLimiter,
  type TurnstileVerifier,
} from '../security/access-control.js';
import { DarkFantasyModerationGate, type ContentModerator } from '../security/moderation.js';
import { LlamaPromptGuard2Adapter, type PromptGuardScanner } from '../security/prompt-guard.js';
import type { InboundChatEvent } from '../transport/transport-adapter.js';
import { WebSocketSpaAdapter } from '../transport/websocket-spa-adapter.js';
import { Stage0HiddenRouter } from './stage0-router.js';

export interface PjowGameServerConfig {
  port?: number;
  host?: string;
  chronicleRepository?: ChronicleRepository;
  llmClient?: LlmClient;
  promptGuard?: PromptGuardScanner;
  moderator?: ContentModerator;
  tokenBucket?: TokenBucketLimiter;
  circuitBreaker?: StudioSpendCircuitBreaker;
  usageLedger?: UsageLedgerRepository;
  inviteKeyValidator?: InviteKeyValidator;
  turnstileVerifier?: TurnstileVerifier;
  wssRateLimiter?: WssConnectionRateLimiter;
  adaptiveBatchWindowMs?: number;
  defaultStartingRoomSlug?: string;
}

interface PlayerRuntimeState {
  playerId: string;
  characterName: string;
  currentRoomId: string;
  subLocaleTag: string;
  originHookId: string;
  onboarded: boolean;
  tags: string[];
}

const GLOBAL_AXIOMS_CACHE_SEGMENT: CacheSegment = {
  cacheKey: 'pjow_world_axioms_v1',
  ttl: '1h',
  scope: 'GLOBAL_AXIOMS',
  content: SEED_DATA.axioms.map((a) => `${a.axiomCode} (${a.title}): ${a.constitutionText}`).join('\n'),
};

/**
 * Modular Monolith Game Server for Project Openworld (v0.1 Closed Alpha).
 *
 * Orchestrates `WebSocketSpaAdapter`, Adaptive `RoomActor` instances, Temporal Fog of War
 * `ChronicleRepository`, `Stage0HiddenRouter`, `LlamaPromptGuard2Adapter`,
 * `DarkFantasyModerationGate`, `TokenBucketLimiter`, `StudioSpendCircuitBreaker`,
 * `LlmClient`, and Diegetic Onboarding end-to-end.
 */
export class PjowGameServer {
  readonly chronicle: ChronicleRepository;
  readonly llmClient: LlmClient;
  readonly promptGuard: PromptGuardScanner;
  readonly moderator: ContentModerator;
  readonly tokenBucket: TokenBucketLimiter;
  readonly circuitBreaker: StudioSpendCircuitBreaker;
  readonly usageLedger: UsageLedgerRepository;
  readonly wssRateLimiter: WssConnectionRateLimiter;
  readonly router: Stage0HiddenRouter;
  readonly transport: WebSocketSpaAdapter;

  private readonly inviteKeyValidator?: InviteKeyValidator;
  private readonly turnstileVerifier?: TurnstileVerifier;
  private readonly defaultStartingRoomSlug: string;
  private readonly rooms = new Map<string, AdaptiveRoomActor>();
  private readonly players = new Map<string, PlayerRuntimeState>();

  constructor(config: PjowGameServerConfig = {}) {
    this.chronicle = config.chronicleRepository ?? new InMemoryChronicleRepository();
    this.usageLedger = config.usageLedger ?? new InMemoryUsageLedger();
    this.circuitBreaker =
      config.circuitBreaker ?? new StudioSpendCircuitBreaker({ hourlyCapUsd: 10.0 });
    this.llmClient =
      config.llmClient ??
      new DeterministicDarkFantasyLlmClient({
        onUsage: async (record: LlmUsageRecord) => {
          this.circuitBreaker.recordSpendMicroUsd(record.costMicroUsd);
          await this.usageLedger.record(record);
        },
      });
    this.promptGuard = config.promptGuard ?? new LlamaPromptGuard2Adapter();
    this.moderator = config.moderator ?? new DarkFantasyModerationGate();
    this.tokenBucket = config.tokenBucket ?? new InMemoryTokenBucketLimiter();
    this.wssRateLimiter = config.wssRateLimiter ?? new WssConnectionRateLimiter();
    this.inviteKeyValidator = config.inviteKeyValidator;
    this.turnstileVerifier = config.turnstileVerifier;
    this.router = new Stage0HiddenRouter();
    this.defaultStartingRoomSlug = config.defaultStartingRoomSlug ?? 'rm_pier_landing';

    this.initializeSeededRooms(config.adaptiveBatchWindowMs);

    this.transport = new WebSocketSpaAdapter({
      port: config.port ?? 0,
      host: config.host ?? '127.0.0.1',
      chronicleRepository: this.chronicle,
      checkConnectionAllowed: (ip) => this.wssRateLimiter.acquireConnection(ip),
      onConnectionClosed: (ip) => this.wssRateLimiter.releaseConnection(ip),
      checkMessageAllowed: async (playerId, text) =>
        this.wssRateLimiter.checkMessage(playerId, text),
      authenticate: async (ctx) => {
        if (this.inviteKeyValidator) {
          const check = this.inviteKeyValidator.validateAndConsume(ctx.inviteKey);
          if (!check.valid) {
            return {
              ok: false,
              errorCode: 'AUTH_FAILED',
              errorMessage: check.reason,
            };
          }
        }
        if (this.turnstileVerifier) {
          const ts = await this.turnstileVerifier.verify(ctx.turnstileToken, ctx.remoteAddress);
          if (!ts.success) {
            return {
              ok: false,
              errorCode: 'AUTH_FAILED',
              errorMessage: 'The harbor warden demands proof that flesh—not clockwork—stands before him.',
            };
          }
        }

        const playerId = ctx.playerId ?? ctx.token ?? `plr_${randomUUID().slice(0, 8)}`;
        let player = this.players.get(playerId);
        let onboardingRequired = false;

        if (!player) {
          const { hook } = renderOpeningOnboardingProse(ctx.originHookId);
          const roomId = this.rooms.has(hook.startingNodeSlug)
            ? hook.startingNodeSlug
            : this.defaultStartingRoomSlug;
          player = {
            playerId,
            characterName: ctx.characterName ?? playerId,
            currentRoomId: roomId,
            subLocaleTag: 'center_hall',
            originHookId: hook.id,
            onboarded: false,
            tags: [...hook.initialTags],
          };
          this.players.set(playerId, player);
          onboardingRequired = true;

          const room = this.getRoom(roomId);
          const enterResult = await room.notifyPlayerEntered(playerId, {
            subLocaleTag: player.subLocaleTag,
            displayName: player.characterName,
            recipientTags: player.tags,
          });
          await this.chronicle.setPlayerJoinedSeq(
            playerId,
            roomId,
            enterResult.joinedSeq,
            player.subLocaleTag,
          );

          // Deliver pure diegetic opening prose on fresh arrival (0 buttons/popups)
          if (ctx.lastCursorId === undefined) {
            setImmediate(() => {
              void this.transport.deliverPrivateEntry({
                playerId,
                roomId,
                roomSeq: enterResult.joinedSeq,
                entryKind: 'ROOM_ENTRY_SNAPSHOT',
                locationTitle: room.getPhysicalState().locationTitle,
                proseText: hook.openingProse,
                snapshot: enterResult.entrySnapshot,
              });
            });
          }
        }

        const activeRoom = this.getRoom(player.currentRoomId);
        return {
          ok: true,
          session: {
            playerId: player.playerId,
            sessionId: `ses_${randomUUID().slice(0, 12)}`,
            characterName: player.characterName,
            roomId: player.currentRoomId,
            roomSeq: activeRoom.getSeq(),
            onboardingRequired,
            originHooks: onboardingRequired ? [...DARK_FANTASY_ORIGIN_HOOKS] : undefined,
          },
        };
      },
    });
  }

  async start(): Promise<{ url: string; port: number }> {
    await this.transport.start((event) => this.handleInboundChat(event));
    return { url: this.transport.getUrl(), port: this.transport.getPort() };
  }

  async stop(): Promise<void> {
    for (const room of this.rooms.values()) {
      await room.shutdownAndFlush();
    }
    await this.transport.stop();
  }

  getRoom(roomId: string): AdaptiveRoomActor {
    const room = this.rooms.get(roomId);
    if (!room) {
      throw new Error(`Unknown roomId: ${roomId}`);
    }
    return room;
  }

  getRoomIds(): string[] {
    return [...this.rooms.keys()];
  }

  async movePlayerToRoom(
    playerId: string,
    targetRoomId: string,
    subLocaleTag = 'center_hall',
  ): Promise<{ joinedSeq: number }> {
    const player = this.players.get(playerId);
    if (player && this.rooms.has(player.currentRoomId)) {
      await this.getRoom(player.currentRoomId).notifyPlayerLeft(playerId);
    }
    const targetRoom = this.getRoom(targetRoomId);
    const entered = await targetRoom.notifyPlayerEntered(playerId, {
      subLocaleTag,
      displayName: player?.characterName ?? playerId,
      recipientTags: player?.tags ?? [],
    });
    await this.chronicle.setPlayerJoinedSeq(playerId, targetRoomId, entered.joinedSeq, subLocaleTag);

    if (player) {
      player.currentRoomId = targetRoomId;
      player.subLocaleTag = subLocaleTag;
    } else {
      this.players.set(playerId, {
        playerId,
        characterName: playerId,
        currentRoomId: targetRoomId,
        subLocaleTag,
        originHookId: DARK_FANTASY_ORIGIN_HOOKS[0]!.id,
        onboarded: true,
        tags: [],
      });
    }

    if (entered.entrySnapshotProse) {
      await this.transport.deliverPrivateEntry({
        playerId,
        roomId: targetRoomId,
        roomSeq: entered.joinedSeq,
        entryKind: 'ROOM_ENTRY_SNAPSHOT',
        locationTitle: targetRoom.getPhysicalState().locationTitle,
        proseText: entered.entrySnapshotProse,
        snapshot: entered.entrySnapshot,
      });
    }

    return { joinedSeq: entered.joinedSeq };
  }

  private async handleInboundChat(event: InboundChatEvent): Promise<void> {
    // Stage 0a: Prompt Injection Guard (<=512 tokens, raw player input only)
    const guardResult = await this.promptGuard.scan(event.rawText, 'RAW_PLAYER_INPUT');
    if (!guardResult.allowed) {
      this.transport.sendFrameToPlayer(event.playerId, {
        type: 'error.diegetic',
        code: 'MODERATION_BLOCKED',
        message: 'A cold shiver rejects those unnatural words; the world bends to no false decree.',
      });
      return;
    }

    // Stage 0b: Dual-Gate M-Rated Dark Fantasy Content Moderation
    const modResult = await this.moderator.moderate(event.rawText);
    if (!modResult.allowed) {
      this.transport.sendFrameToPlayer(event.playerId, {
        type: 'error.diegetic',
        code: 'MODERATION_BLOCKED',
        message:
          modResult.diegeticBlockMessage ??
          'The chronicle refuses to record that utterance.',
      });
      return;
    }

    const player = this.players.get(event.playerId);
    const roomId = player?.currentRoomId ?? this.defaultStartingRoomSlug;
    const room = this.getRoom(roomId);

    if (event.subLocaleTag && player) {
      player.subLocaleTag = event.subLocaleTag;
      room.updatePlayerSubLocale(event.playerId, event.subLocaleTag);
    }

    // First natural-language reply completes diegetic onboarding silently
    if (player && !player.onboarded) {
      const extracted = extractOnboardingProfileFromNaturalInput({
        playerId: player.playerId,
        rawInput: event.rawText,
        hookId: player.originHookId,
      });
      player.onboarded = true;
      player.tags = extracted.inferredTags;
      if (extracted.privateFirstCue) {
        await this.transport.deliverPrivateEntry({
          playerId: player.playerId,
          roomId,
          roomSeq: room.getSeq(),
          entryKind: 'PRIVATE_CUE',
          proseText: extracted.privateFirstCue,
        });
      }
    }

    // Stage 0c: Hidden Natural-Language Router
    const route = this.router.route(
      event.rawText,
      Boolean(event.whisperTargetIds && event.whisperTargetIds.length > 0),
    );

    if (route.intentKind === 'WHISPER_SUBGROUP') {
      const whisperScope = room.resolveWhisperScope({
        senderPlayerId: event.playerId,
        targetPlayerIds: event.whisperTargetIds ?? [],
        overrideSubLocaleTag: event.subLocaleTag,
      });
      const speakerName = player?.characterName ?? 'A figure';
      await this.transport.deliverWhisper({
        roomId,
        roomSeq: room.getSeq(),
        subLocaleTag: whisperScope.subLocaleTag,
        whisperRecipientIds: whisperScope.whisperRecipientIds,
        whisperProse: `${speakerName} leans close in the ${whisperScope.subLocaleTag.replaceAll('_', ' ')} and murmurs: "${event.rawText}"`,
        vagueObserverIds: whisperScope.vagueObserverIds,
        vagueObserverCue: `From across the room near the ${whisperScope.subLocaleTag.replaceAll('_', ' ')}, two shadows lean together in hushed urgency, their words lost beneath the rain.`,
        senderPlayerId: event.playerId,
        senderInputEcho: event.rawText,
      });
      return;
    }

    if (route.lane === 'LANE_A_DETERMINISTIC' && route.intentKind === 'LOOK_AROUND') {
      const phys = room.getPhysicalState();
      await this.transport.deliverPrivateEntry({
        playerId: event.playerId,
        roomId,
        roomSeq: room.getSeq(),
        entryKind: 'SYSTEM_CHRONICLE',
        proseText: phys.baseSensoryProse,
        playerInputEcho: event.rawText,
      });
      return;
    }

    // Token Bucket & Spend Circuit Breaker before invoking LLM pipeline
    const bucket = await this.tokenBucket.consumeLlmAction({
      playerId: event.playerId,
      estimatedTokens: 3_000,
    });
    if (!bucket.allowed) {
      this.transport.sendFrameToPlayer(event.playerId, {
        type: 'error.diegetic',
        code: 'RATE_LIMITED',
        message: 'Catch your breath a moment before forcing the world’s hand again.',
        retryAfterMs: bucket.retryAfterMs,
      });
      return;
    }

    const cb = this.circuitBreaker.evaluate(
      route.requiresOnDemandReasoning ? 'MID_CREATIVE' : 'FAST_WORKHORSE',
      route.requiresOnDemandReasoning,
    );
    if (!cb.allowLlmCall) {
      this.transport.sendFrameToPlayer(event.playerId, {
        type: 'error.diegetic',
        code: 'CIRCUIT_BREAKER',
        message: cb.diegeticNotice ?? 'A heavy ash-mist stills the chronicler’s ink for a moment.',
      });
      return;
    }

    const presentIds = room.getPresentPlayerIdsAtSeq(room.getSeq() + 1);
    await this.transport.signalRoomProcessing(roomId, presentIds, room.getSeq(), room.getMode());

    await room.enqueueAction({
      actionId: event.clientMessageId,
      playerId: event.playerId,
      rawText: event.rawText,
      receivedAtMs: event.timestampMs,
      isHiddenIntent: room.getMode() === 'TACTICAL_ROUND',
      subLocaleTag: event.subLocaleTag,
      whisperTargetIds: event.whisperTargetIds,
    });
  }

  private async handleCommittedBatch(batch: CommittedTickBatch): Promise<{
    mutatedPhysicalState?: boolean;
  }> {
    const room = this.getRoom(batch.roomId);
    const phys = room.getPhysicalState();
    const combinedInput = batch.actions.map((a) => `${a.playerId}: ${a.rawText}`).join('\n');
    const playerInputEchoByPlayer: Record<string, string> = {};
    for (const action of batch.actions) {
      playerInputEchoByPlayer[action.playerId] = action.rawText;
    }

    const requiresReasoning = batch.actions.some((a) =>
      this.router.route(a.rawText).requiresOnDemandReasoning,
    );
    const cb = this.circuitBreaker.evaluate(
      requiresReasoning ? 'MID_CREATIVE' : 'FAST_WORKHORSE',
      requiresReasoning,
    );

    const rawTokenStream = this.llmClient.streamText({
      tier: cb.effectiveTier,
      purpose: 'NARRATOR',
      roomId: batch.roomId,
      playerId: batch.actions[0]?.playerId,
      presentPlayerIds: batch.presentPlayerIds,
      systemSegments: [
        GLOBAL_AXIOMS_CACHE_SEGMENT,
        {
          cacheKey: `room_${batch.roomId}_v1`,
          ttl: '5m',
          scope: 'HOT_ROOM',
          content: `${phys.locationTitle}: ${phys.baseSensoryProse}`,
        },
      ],
      userPayload: combinedInput,
      temperature: 0.7,
      maxOutputTokens: 450,
      reasoning: {
        enabled: cb.allowReasoning,
        maxThinkingTokens: cb.allowReasoning ? 1000 : 0,
      },
      allowDarkFantasyFallback: true,
    });

    async function* textOnlyStream(): AsyncIterable<string> {
      for await (const chunk of rawTokenStream) {
        if (chunk.delta) {
          yield chunk.delta;
        }
      }
    }

    await this.transport.fanOutScopedStream({
      roomId: batch.roomId,
      roomSeq: batch.roomSeq,
      tickBatchId: batch.tickBatchId,
      publicRecipientIds: batch.presentPlayerIds,
      playerInputEchoByPlayer,
      rawNarratorStream: textOnlyStream(),
    });

    return { mutatedPhysicalState: true };
  }

  private initializeSeededRooms(adaptiveBatchWindowMs?: number): void {
    const l6Rooms = SEED_DATA.worldNodes.filter((n) => n.lodLevel === 'L6');
    for (const node of l6Rooms) {
      const npcs = SEED_DATA.npcs
        .filter((npc) => npc.currentNodeSlug === node.slug)
        .map((npc) => ({
          npcId: npc.slug,
          name: npc.name,
          roleTitle: npc.roleTitle,
          isAlive: true,
        }));

      const sensoryBaseline =
        typeof node.skinJson['sensory_baseline'] === 'string'
          ? node.skinJson['sensory_baseline']
          : node.name;
      const props = Array.isArray(node.skeletonJson['props'])
        ? node.skeletonJson['props'].map(String)
        : [];
      const flags: Record<string, boolean | string | number> = {};
      for (const [k, v] of Object.entries(node.ambientFlagsJson)) {
        if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') {
          flags[k] = v;
        }
      }

      const actor = new AdaptiveRoomActor({
        roomId: node.slug,
        slug: node.slug,
        locationTitle: node.name,
        mutabilityZone: node.mutabilityZone as MutabilityZone,
        ambientManaDensity: node.ambientManaDensity,
        baseSkinRef: node.slug,
        baseSensoryProse: sensoryBaseline,
        ambientFlags: flags,
        visibleProps: props,
        visibleNpcs: npcs,
        adaptiveBatchWindowMs,
        onBatchCommit: (batch) => this.handleCommittedBatch(batch),
      });

      this.rooms.set(node.slug, actor);
    }
  }
}
