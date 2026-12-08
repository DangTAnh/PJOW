import WebSocket from 'ws';
import {
  parseServerFrame,
  type GoldenEvalCase,
  type GoldenEvalResult,
  type ServerFrame,
} from '@pjow/protocol';
import {
  AdaptiveRoomActor,
  DeterministicDarkFantasyLlmClient,
  InMemoryChronicleRepository,
  WebSocketSpaAdapter,
  type CommittedTickBatch,
} from '@pjow/server';
import { AssertionCollector } from '../helpers.js';
import type { RegisteredGoldenEval } from '../types.js';

interface WsClientHandle {
  ws: WebSocket;
  frames: ServerFrame[];
  firstDeltaAtMs?: number;
  close: () => Promise<void>;
}

async function openClient(url: string, playerId: string): Promise<WsClientHandle> {
  const ws = new WebSocket(url);
  const handle: WsClientHandle = {
    ws,
    frames: [],
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((resolve) => {
        ws.once('close', () => resolve());
        ws.close();
      });
    },
  };

  ws.on('message', (raw) => {
    const parsed = parseServerFrame(JSON.parse(raw.toString()));
    if (!parsed.success) return;
    handle.frames.push(parsed.data);
    if (
      handle.firstDeltaAtMs === undefined &&
      (parsed.data.type === 'scene.stream.delta' || parsed.data.type === 'public_chunk')
    ) {
      handle.firstDeltaAtMs = performance.now();
    }
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  ws.send(JSON.stringify({ type: 'auth.hello', playerId, characterName: playerId }));
  await new Promise<void>((resolve) => {
    const poll = () => {
      if (handle.frames.some((f) => f.type === 'auth.welcome')) resolve();
      else setTimeout(poll, 5);
    };
    poll();
  });

  return handle;
}

export const EVAL_08_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-08',
  slug: 'EVAL-08-ROOM-ACTOR-ADAPTIVE-STREAMING',
  title: 'Adaptive RoomActor Batching & 90/10 Live WebSocket Streaming (<1s TTFT)',
  milestone: 'M4',
  category: 'CONCURRENCY_FOG_OF_WAR',
  setupSeed: 'dry_bone_tavern_solo_vs_5_player_conflict',
  inputs: [
    { actorId: 'solo-1', rawChat: '10 sequential solo commands in SOLO_FIFO mode (0ms wait).' },
    { actorId: 'p1', rawChat: 'I kick the oil lantern across the stairs!' },
    { actorId: 'p2', rawChat: 'I vault onto the mezzanine using a mana burst!' },
    { actorId: 'p3', rawChat: 'I sprint toward the warped pine tavern door!' },
    { actorId: 'p4', rawChat: 'I draw my blackiron blade and step between the tables!' },
    { actorId: 'p5', rawChat: 'I draw my curved dagger and watch the assassin!' },
  ],
  assertions: {
    maxLatencyMs: 1000,
    dbInvariants: [
      'SOLO_FIFO executes 10/10 commands with batchWaitMs === 0',
      'ADAPTIVE_BATCH coalesces 5 conflicting actors into 1 commit and 1 Narrator LLM call',
      'Live WebSocket stream TTFT < 1,000ms across all 5 connected clients',
      'TACTICAL_ROUND holds hidden intents until combatants lock in',
    ],
  },
};

export const eval08RoomActorStreaming: RegisteredGoldenEval = {
  definition: EVAL_08_DEFINITION,
  async run(): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. (a) SOLO_FIFO: 1 player executes 10 sequential commands with 0ms batch wait
    const soloBatches: CommittedTickBatch[] = [];
    const soloRoom = new AdaptiveRoomActor({
      roomId: 'rm_solo_test',
      locationTitle: 'Quiet Cellar',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      baseSensoryProse: 'Damp stone walls smell of sour wine.',
      onBatchCommit: async (batch) => {
        soloBatches.push(batch);
      },
    });
    await soloRoom.notifyPlayerEntered('solo-1', { displayName: 'Solo' });
    for (let i = 1; i <= 10; i++) {
      await soloRoom.enqueueAction({
        actionId: `solo-act-${i}`,
        playerId: 'solo-1',
        rawText: `I inspect barrel number ${i}.`,
        receivedAtMs: Date.now(),
        isHiddenIntent: false,
      });
    }
    await soloRoom.shutdownAndFlush();

    checks.check(
      '(a) SOLO_FIFO commits 10/10 sequential actions immediately with batchWaitMs === 0',
      soloBatches.length === 10 &&
        soloBatches.every((b) => b.mode === 'SOLO_FIFO' && b.batchWaitMs === 0),
      `batches=${soloBatches.length}`,
    );

    // 2. (b) ADAPTIVE_BATCH (spec 2.5-4.0s window w/ Early-Flush) + Real 5-Client WebSocket 90/10 Fan-Out
    const chronicle = new InMemoryChronicleRepository();
    const adapter = new WebSocketSpaAdapter({ port: 0, chronicleRepository: chronicle });
    const llm = new DeterministicDarkFantasyLlmClient({ streamChunkSize: 16, chunkDelayMs: 0 });
    await adapter.start(async () => undefined);

    let narratorCalls = 0;
    const multiBatches: CommittedTickBatch[] = [];
    let lastFanOutTtftMs = Infinity;
    const clients: WsClientHandle[] = [];

    const tavernRoom = new AdaptiveRoomActor({
      roomId: 'rm_dry_bone_main_hall',
      locationTitle: 'Dry Bone Main Hall',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      baseSensoryProse: 'Sour ale and iron dust hang thick in the arid air.',
      adaptiveBatchWindowMs: 3000, // Canonical 2.5-4.0s window; early-flush fires when all 5 submit!
      onBatchCommit: async (batch) => {
        multiBatches.push(batch);
        narratorCalls += 1;

        const rawStream = llm.streamText({
          tier: 'FAST_WORKHORSE',
          purpose: 'NARRATOR',
          roomId: batch.roomId,
          presentPlayerIds: batch.presentPlayerIds,
          systemSegments: [
            { cacheKey: 'axioms', ttl: '1h', scope: 'GLOBAL_AXIOMS', content: 'Axioms' },
          ],
          userPayload: batch.actions.map((a) => `${a.playerId}: ${a.rawText}`).join('\n'),
          temperature: 0.7,
          maxOutputTokens: 300,
          reasoning: { enabled: false, maxThinkingTokens: 0 },
        });

        async function* textOnly(): AsyncIterable<string> {
          for await (const chunk of rawStream) {
            if (chunk.delta) yield chunk.delta;
          }
        }

        const fanOut = await adapter.fanOutScopedStream({
          roomId: batch.roomId,
          roomSeq: batch.roomSeq,
          tickBatchId: batch.tickBatchId,
          publicRecipientIds: batch.presentPlayerIds,
          rawNarratorStream: textOnly(),
        });
        lastFanOutTtftMs = fanOut.ttftMs;
        return { mutatedPhysicalState: true };
      },
    });

    try {
      const playerIds = ['p1', 'p2', 'p3', 'p4', 'p5'];
      for (const pid of playerIds) {
        const client = await openClient(adapter.getUrl(), pid);
        clients.push(client);
        const enter = await tavernRoom.notifyPlayerEntered(pid, { displayName: pid });
        await chronicle.setPlayerJoinedSeq(pid, 'rm_dry_bone_main_hall', enter.joinedSeq, 'center_hall');
      }

      checks.check(
        '(b) Multi-player room automatically enters ADAPTIVE_BATCH mode',
        tavernRoom.getMode() === 'ADAPTIVE_BATCH',
        `mode=${tavernRoom.getMode()}`,
      );

      const batchSubmitStartMs = performance.now();
      const conflictingActions = [
        { playerId: 'p1', rawText: 'I kick the oil lantern across the wooden stairs!' },
        { playerId: 'p2', rawText: 'I vault upward onto the mezzanine with a burst of mana!' },
        { playerId: 'p3', rawText: 'I bolt for the warped pine tavern door!' },
        { playerId: 'p4', rawText: 'I draw my blackiron sword and guard the bar!' },
        { playerId: 'p5', rawText: 'I draw my curved dagger and step into the smoke!' },
      ];

      for (const [idx, act] of conflictingActions.entries()) {
        await tavernRoom.enqueueAction({
          actionId: `conflict-${idx + 1}`,
          playerId: act.playerId,
          rawText: act.rawText,
          receivedAtMs: Date.now(),
          isHiddenIntent: false,
        });
      }

      // Wait for early-flushed batch & WS stream end on all 5 clients
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 2000;
        const poll = () => {
          const allDone = clients.every((c) => c.frames.some((f) => f.type === 'scene.stream.end'));
          if (allDone && multiBatches.length === 1) {
            resolve();
          } else if (Date.now() > deadline) {
            reject(new Error('Timed out waiting for 5-client adaptive batch fan-out'));
          } else {
            setTimeout(poll, 10);
          }
        };
        poll();
      });

      const maxClientTtftMs = Math.max(
        ...clients.map((c) => Math.max(0, (c.firstDeltaAtMs ?? performance.now()) - batchSubmitStartMs)),
      );

      checks.check(
        '(b) 5 conflicting actions coalesce into EXACTLY 1 Adaptive Batch with Early-Flush (< 3000ms)',
        multiBatches.length === 1 &&
          multiBatches[0]?.actions.length === 5 &&
          multiBatches[0].earlyFlushed === true &&
          multiBatches[0].batchWaitMs < 3000,
      );
      checks.check(
        '(b) 1 single Narrator LLM call serves all 5 WebSocket clients (zero N-times LLM multiplication)',
        narratorCalls === 1 &&
          chronicle.getPublicNarrationCount('rm_dry_bone_main_hall') === 1 &&
          clients.every((c) => c.frames.some((f) => f.type === 'scene.stream.delta')),
        `narratorCalls=${narratorCalls}`,
      );
      checks.check(
        '(b) Live WebSocket 90/10 streaming TTFT < 1,000ms across all 5 clients',
        lastFanOutTtftMs < 1000 && maxClientTtftMs < 1000,
        `adapterTtft=${lastFanOutTtftMs.toFixed(1)}ms, maxClientTtft=${maxClientTtftMs.toFixed(1)}ms`,
      );

      // 3. (c) TACTICAL_ROUND simultaneous hidden-intent window
      const tacticalBatches: CommittedTickBatch[] = [];
      const siegeRoom = new AdaptiveRoomActor({
        roomId: 'rm_siege_gate',
        locationTitle: 'Mirewatch Toll Gate',
        mutabilityZone: 'CIVILIZED_FRONTIER',
        baseSensoryProse: 'Rain slicks the iron portcullis.',
        onBatchCommit: async (batch) => {
          tacticalBatches.push(batch);
        },
      });
      await siegeRoom.notifyPlayerEntered('duelist-1');
      await siegeRoom.notifyPlayerEntered('duelist-2');
      siegeRoom.triggerTacticalRound(['duelist-1', 'duelist-2'], 12_000);
      checks.check('(c) triggerTacticalRound enters TACTICAL_ROUND mode', siegeRoom.getMode() === 'TACTICAL_ROUND');

      await siegeRoom.enqueueAction({
        actionId: 'tac-1',
        playerId: 'duelist-1',
        rawText: 'I feint left and thrust low.',
        receivedAtMs: Date.now(),
        isHiddenIntent: true,
      });
      checks.check(
        '(c) TACTICAL_ROUND holds first hidden intent until opponent locks in',
        tacticalBatches.length === 0,
      );

      await siegeRoom.enqueueAction({
        actionId: 'tac-2',
        playerId: 'duelist-2',
        rawText: 'I parry with blackiron and step inside.',
        receivedAtMs: Date.now(),
        isHiddenIntent: true,
      });
      await siegeRoom.shutdownAndFlush();

      checks.check(
        '(c) TACTICAL_ROUND resolves simultaneously once all combatants submit hidden intents',
        tacticalBatches.length === 1 &&
          tacticalBatches[0]?.mode === 'TACTICAL_ROUND' &&
          tacticalBatches[0].actions.every((a) => a.isHiddenIntent),
      );

      return checks.toEvalResult(EVAL_08_DEFINITION, {
        soloZeroWaitCommits: soloBatches.length,
        adaptiveBatchActors: 5,
        narratorCallsForFiveActors: narratorCalls,
        adapterTtftMs: Number(lastFanOutTtftMs.toFixed(2)),
        maxClientTtftMs: Number(maxClientTtftMs.toFixed(2)),
      });
    } finally {
      await tavernRoom.shutdownAndFlush();
      for (const c of clients) {
        await c.close();
      }
      await adapter.stop();
    }
  },
};
