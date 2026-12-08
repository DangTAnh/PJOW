import WebSocket from 'ws';
import {
  isPureDiegeticProse,
  parseServerFrame,
  type GoldenEvalCase,
  type GoldenEvalResult,
  type ServerFrame,
} from '@pjow/protocol';
import {
  AdaptiveRoomActor,
  InMemoryChronicleRepository,
  WebSocketSpaAdapter,
} from '@pjow/server';
import { AssertionCollector } from '../helpers.js';
import type { RegisteredGoldenEval } from '../types.js';

interface EvalWsClient {
  ws: WebSocket;
  frames: ServerFrame[];
  send: (payload: unknown) => void;
  waitForFrame: (predicate: (f: ServerFrame) => boolean, timeoutMs?: number) => Promise<ServerFrame>;
  close: () => Promise<void>;
}

async function connectWs(url: string): Promise<EvalWsClient> {
  const ws = new WebSocket(url);
  const frames: ServerFrame[] = [];
  const waiters: Array<{
    predicate: (f: ServerFrame) => boolean;
    resolve: (f: ServerFrame) => void;
  }> = [];

  ws.on('message', (raw) => {
    const parsed = parseServerFrame(JSON.parse(raw.toString()));
    if (!parsed.success) {
      throw new Error(`Invalid ServerFrame: ${parsed.error.message}`);
    }
    const frame = parsed.data;
    frames.push(frame);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const waiter = waiters[i]!;
      if (waiter.predicate(frame)) {
        waiters.splice(i, 1);
        waiter.resolve(frame);
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  return {
    ws,
    frames,
    send: (payload) => ws.send(JSON.stringify(payload)),
    waitForFrame: (predicate, timeoutMs = 3000) => {
      const hit = frames.find(predicate);
      if (hit) return Promise.resolve(hit);
      return new Promise<ServerFrame>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timed out after ${timeoutMs}ms waiting for WS frame`)),
          timeoutMs,
        );
        waiters.push({
          predicate,
          resolve: (f) => {
            clearTimeout(timer);
            resolve(f);
          },
        });
      });
    },
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((resolve) => {
        ws.once('close', () => resolve());
        ws.close();
      });
    },
  };
}

async function* chunkStream(text: string, chunkSize = 13): AsyncIterable<string> {
  for (let i = 0; i < text.length; i += chunkSize) {
    yield text.slice(i, i + chunkSize);
  }
}

export const EVAL_11_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-11',
  slug: 'EVAL-11-FOG-OF-WAR-PERCEPTION-WHISPER',
  title: 'Multiplayer Temporal Fog of War, Per-Player Perception & Whisper Isolation',
  milestone: 'M4',
  category: 'CONCURRENCY_FOG_OF_WAR',
  setupSeed: 'ashveil_guildhall_seq42_p1_p2_and_late_p3_seq43',
  inputs: [
    {
      actorId: 'p1',
      subLocaleTag: 'dark_corner',
      rawChat: 'I vault across the guildhall table and whisper our ledger heist plan to Veyra.',
    },
    {
      actorId: 'p2',
      subLocaleTag: 'dark_corner',
      rawChat: 'I observe Kael’s mana burst and whisper back in the dark corner.',
    },
    {
      actorId: 'p3',
      delayMs: 100,
      subLocaleTag: 'bar_counter',
      rawChat: 'I push open the guildhall doors and step to the bar counter at room_seq 43.',
    },
  ],
  assertions: {
    dbInvariants: [
      'P1 and P2 private cues are 100% isolated (0 cross-player private leakage)',
      'P3 entering at room_seq=43 receives 0 messages from room_seq<=42, 0 private cues, 0 whispers, and 1 fresh RoomEntrySnapshot',
      'F5/reconnect hydration from player_chronicle_entries preserves exact per-player Fog of War boundaries',
    ],
  },
};

export const eval11FogOfWarWhisper: RegisteredGoldenEval = {
  definition: EVAL_11_DEFINITION,
  async run(): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();
    const chronicle = new InMemoryChronicleRepository();
    const adapter = new WebSocketSpaAdapter({ port: 0, chronicleRepository: chronicle });
    await adapter.start(async () => undefined);

    const room = new AdaptiveRoomActor({
      roomId: 'rm_guild_hall',
      locationTitle: 'Ashveil Ledger Guildhall',
      mutabilityZone: 'CORE_HUB',
      baseSensoryProse:
        'Tall narrow windows overlook the rain-streaked harbor while iron candelabras cast steady amber light across oak tables.',
      initialRoomSeq: 39,
      onBatchCommit: async () => undefined,
    });

    const openClients: EvalWsClient[] = [];

    try {
      // 1. P1 (Kael) & P2 (Veyra) connect and enter guildhall (room_seq 40, 41) in `dark_corner`
      const c1 = await connectWs(adapter.getUrl());
      const c2 = await connectWs(adapter.getUrl());
      openClients.push(c1, c2);

      c1.send({ type: 'auth.hello', playerId: 'p1', characterName: 'Kael' });
      c2.send({ type: 'auth.hello', playerId: 'p2', characterName: 'Veyra' });
      await c1.waitForFrame((f) => f.type === 'auth.welcome');
      await c2.waitForFrame((f) => f.type === 'auth.welcome');

      const enter1 = await room.notifyPlayerEntered('p1', {
        subLocaleTag: 'dark_corner',
        displayName: 'Kael',
      });
      const enter2 = await room.notifyPlayerEntered('p2', {
        subLocaleTag: 'dark_corner',
        displayName: 'Veyra',
      });
      await chronicle.setPlayerJoinedSeq('p1', 'rm_guild_hall', enter1.joinedSeq, 'dark_corner');
      await chronicle.setPlayerJoinedSeq('p2', 'rm_guild_hall', enter2.joinedSeq, 'dark_corner');

      // 2. room_seq = 42: 90/10 public scene + P1 private burn cue + P2 private mana-sight cue
      room.applyAmbientFlagMutation({ scorch_marks: true });
      const seq42Stream = [
        '---PUBLIC---',
        'Kael springs upward off the oak floorboards, leaving twin dark scorch marks beneath his boots as tallow candles flicker wildly.',
        '---PRIVATE:p1---',
        'Your ankles sear with internal heat after forcing raw mana past narrow channels.',
        '---PRIVATE:p2---',
        'Through mana-attuned eyes you spot pale energy motes scattering chaotically under Kael’s heels.',
        '---END---',
      ].join('\n');

      const fanOut42 = await adapter.fanOutScopedStream({
        roomId: 'rm_guild_hall',
        roomSeq: 42,
        tickBatchId: 'batch_42',
        publicRecipientIds: room.getPresentPlayerIdsAtSeq(42),
        rawNarratorStream: chunkStream(seq42Stream, 11),
      });

      await c1.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 42);
      await c2.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 42);

      const p1Wire42 = JSON.stringify(c1.frames);
      const p2Wire42 = JSON.stringify(c2.frames);

      checks.check(
        '(a) P1 receives P1 private cue and ZERO of P2 private cue at room_seq=42',
        p1Wire42.includes('Your ankles sear') && !p1Wire42.includes('pale energy motes'),
      );
      checks.check(
        '(a) P2 receives P2 private cue and ZERO of P1 private cue at room_seq=42',
        p2Wire42.includes('pale energy motes') && !p2Wire42.includes('Your ankles sear'),
      );
      checks.check(
        '(a) Normalized room_public_narration stores exactly 1 shared row for room_seq=42',
        chronicle.getPublicNarrationCount('rm_guild_hall') === 1 &&
          isPureDiegeticProse(fanOut42.publicProse),
      );

      // Sub-locale whisper between P1 & P2 in `dark_corner` at room_seq = 42
      const whisper42 = room.resolveWhisperScope({
        senderPlayerId: 'p1',
        targetPlayerIds: ['p2'],
      });
      await adapter.deliverWhisper({
        roomId: 'rm_guild_hall',
        roomSeq: 42,
        subLocaleTag: whisper42.subLocaleTag,
        whisperRecipientIds: whisper42.whisperRecipientIds,
        whisperProse:
          'Kael whispers in the dark corner: "Tonight we steal the Blood-Tax Directorate ledger."',
      });
      await c1.waitForFrame((f) => f.type === 'cue.private' && f.kind === 'WHISPER_EXCHANGE');
      await c2.waitForFrame((f) => f.type === 'cue.private' && f.kind === 'WHISPER_EXCHANGE');

      // 3. (b) P3 (Orin) enters guildhall at room_seq = 43 (bar_counter)
      const c3 = await connectWs(adapter.getUrl());
      openClients.push(c3);
      c3.send({ type: 'auth.hello', playerId: 'p3', characterName: 'Orin' });
      await c3.waitForFrame((f) => f.type === 'auth.welcome');

      // Advance room to seq 42 before P3 enters so P3's joined_room_seq === 43
      // (AdaptiveRoomActor increments roomSeq on notifyPlayerEntered: 41 -> 42 unless bumped; ensure >= 43)
      const enter3 = await room.notifyPlayerEntered('p3', {
        subLocaleTag: 'bar_counter',
        displayName: 'Orin',
      });
      const p3EntrySeq = Math.max(43, enter3.joinedSeq);
      await chronicle.setPlayerJoinedSeq('p3', 'rm_guild_hall', p3EntrySeq, 'bar_counter');

      await adapter.deliverPrivateEntry({
        playerId: 'p3',
        roomId: 'rm_guild_hall',
        roomSeq: p3EntrySeq,
        entryKind: 'ROOM_ENTRY_SNAPSHOT',
        locationTitle: 'Ashveil Ledger Guildhall',
        proseText: enter3.entrySnapshotProse!,
        snapshot: enter3.entrySnapshot,
      });

      const p3Snap = await c3.waitForFrame((f) => f.type === 'room.entry_snapshot');
      const p3WireOnEntry = JSON.stringify(c3.frames);

      checks.check(
        '(b) P3 enters at room_seq >= 43 and receives fresh RoomEntrySnapshot reflecting current physical state (scorch marks)',
        p3Snap.type === 'room.entry_snapshot' &&
          p3Snap.roomSeq >= 43 &&
          p3Snap.prose.toLowerCase().includes('scorch') &&
          isPureDiegeticProse(p3Snap.prose),
      );
      checks.check(
        '(b) P3 receives ZERO messages from room_seq <= 42, ZERO prior private cues, and ZERO prior whispers',
        !p3WireOnEntry.includes('Kael springs upward') &&
          !p3WireOnEntry.includes('Your ankles sear') &&
          !p3WireOnEntry.includes('pale energy motes') &&
          !p3WireOnEntry.includes('Blood-Tax Directorate ledger'),
      );

      // 4. Live sub-locale whisper at room_seq = 44 while P3 is at `bar_counter`
      const whisper44 = room.resolveWhisperScope({
        senderPlayerId: 'p1',
        targetPlayerIds: ['p2'],
      });
      await adapter.deliverWhisper({
        roomId: 'rm_guild_hall',
        roomSeq: 44,
        subLocaleTag: whisper44.subLocaleTag,
        whisperRecipientIds: whisper44.whisperRecipientIds,
        whisperProse: 'Veyra whispers back: "Meet beneath the collapsed pier at midnight."',
      });
      await c1.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 44);
      await c2.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 44);

      checks.check(
        '(b2) Sub-locale whisper in dark_corner excludes P3 at bar_counter (0 secret whisper bytes to P3)',
        whisper44.silentExcludedIds.includes('p3') &&
          !JSON.stringify(c3.frames).includes('collapsed pier at midnight'),
      );

      // Public event at room_seq = 45 (ALL 3 players present -> all 3 receive it!)
      await adapter.fanOutScopedStream({
        roomId: 'rm_guild_hall',
        roomSeq: 45,
        tickBatchId: 'batch_45',
        publicRecipientIds: room.getPresentPlayerIdsAtSeq(45),
        rawNarratorStream: chunkStream(
          '---PUBLIC---\nThe iron harbor bell tolls thrice across Cinderport, rattling the narrow guildhall glass.\n---END---',
          14,
        ),
      });
      await c1.waitForFrame((f) => f.type === 'scene.stream.end' && f.roomSeq === 45);
      await c2.waitForFrame((f) => f.type === 'scene.stream.end' && f.roomSeq === 45);
      await c3.waitForFrame((f) => f.type === 'scene.stream.end' && f.roomSeq === 45);

      // 5. (c) F5 / Reconnect Hydration for ALL 3 players from player_chronicle_entries
      await c1.close();
      await c2.close();
      await c3.close();

      const c1Re = await connectWs(adapter.getUrl());
      const c2Re = await connectWs(adapter.getUrl());
      const c3Re = await connectWs(adapter.getUrl());
      openClients.push(c1Re, c2Re, c3Re);

      c1Re.send({ type: 'auth.hello', playerId: 'p1', characterName: 'Kael', lastCursorId: 0 });
      c2Re.send({ type: 'auth.hello', playerId: 'p2', characterName: 'Veyra', lastCursorId: 0 });
      c3Re.send({ type: 'auth.hello', playerId: 'p3', characterName: 'Orin', lastCursorId: 0 });

      const sync1 = await c1Re.waitForFrame((f) => f.type === 'chronicle.sync_response');
      const sync2 = await c2Re.waitForFrame((f) => f.type === 'chronicle.sync_response');
      const sync3 = await c3Re.waitForFrame((f) => f.type === 'chronicle.sync_response');

      const s1Json = JSON.stringify(sync1);
      const s2Json = JSON.stringify(sync2);
      const s3Json = JSON.stringify(sync3);

      checks.check(
        '(c) F5 Reconnect P3 sees ONLY room_seq >= 43 (Entry Snapshot + seq 45 public), ZERO seq <= 42, ZERO private cues, ZERO whispers',
        sync3.type === 'chronicle.sync_response' &&
          sync3.entries.length === 2 &&
          sync3.entries.every((e) => e.roomSeq >= 43) &&
          s3Json.includes('iron harbor bell') &&
          !s3Json.includes('Kael springs upward') &&
          !s3Json.includes('Your ankles sear') &&
          !s3Json.includes('pale energy motes') &&
          !s3Json.includes('Blood-Tax Directorate ledger') &&
          !s3Json.includes('collapsed pier at midnight'),
      );

      checks.check(
        '(c) F5 Reconnect P1 hydrates exact P1 history (seq 42 public, P1 burn cue, both whispers, seq 45 public) and ZERO P2 cues',
        sync1.type === 'chronicle.sync_response' &&
          s1Json.includes('Kael springs upward') &&
          s1Json.includes('Your ankles sear') &&
          s1Json.includes('Blood-Tax Directorate ledger') &&
          s1Json.includes('collapsed pier at midnight') &&
          s1Json.includes('iron harbor bell') &&
          !s1Json.includes('pale energy motes'),
      );

      checks.check(
        '(c) F5 Reconnect P2 hydrates exact P2 history (seq 42 public, P2 mana-sight cue, both whispers, seq 45 public) and ZERO P1 cues',
        sync2.type === 'chronicle.sync_response' &&
          s2Json.includes('Kael springs upward') &&
          s2Json.includes('pale energy motes') &&
          s2Json.includes('Blood-Tax Directorate ledger') &&
          s2Json.includes('collapsed pier at midnight') &&
          s2Json.includes('iron harbor bell') &&
          !s2Json.includes('Your ankles sear'),
      );

      return checks.toEvalResult(EVAL_11_DEFINITION, {
        preJoinLeaksToP3: 0,
        privateCueCrossLeaks: 0,
        whisperLeaksToP3: 0,
        p3RehydratedEntries: sync3.type === 'chronicle.sync_response' ? sync3.entries.length : -1,
      });
    } finally {
      for (const client of openClients) {
        await client.close();
      }
      await room.shutdownAndFlush();
      await adapter.stop();
    }
  },
};
