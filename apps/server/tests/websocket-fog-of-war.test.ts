import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { isPureDiegeticProse, parseServerFrame, type ServerFrame } from '@pjow/protocol';
import { InMemoryChronicleRepository } from '../src/chronicle/repository.js';
import { PjowGameServer } from '../src/engine/game-server.js';
import { AdaptiveRoomActor } from '../src/room/room-actor.js';
import { InviteKeyValidator } from '../src/security/access-control.js';
import { WebSocketSpaAdapter } from '../src/transport/websocket-spa-adapter.js';

interface TestWsClient {
  ws: WebSocket;
  frames: ServerFrame[];
  send: (payload: unknown) => void;
  waitForFrame: (predicate: (f: ServerFrame) => boolean, timeoutMs?: number) => Promise<ServerFrame>;
  close: () => Promise<void>;
}

async function connectClient(url: string): Promise<TestWsClient> {
  const ws = new WebSocket(url);
  const frames: ServerFrame[] = [];
  const waiters: Array<{
    predicate: (f: ServerFrame) => boolean;
    resolve: (f: ServerFrame) => void;
  }> = [];

  ws.on('message', (data) => {
    const parsed = parseServerFrame(JSON.parse(data.toString()));
    if (!parsed.success) {
      throw new Error(`Invalid ServerFrame received: ${parsed.error.message}`);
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
      const existing = frames.find(predicate);
      if (existing) {
        return Promise.resolve(existing);
      }
      return new Promise<ServerFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for matching WebSocket frame after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push({
          predicate,
          resolve: (frame) => {
            clearTimeout(timer);
            resolve(frame);
          },
        });
      });
    },
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) {
        return;
      }
      await new Promise<void>((resolve) => {
        ws.once('close', () => resolve());
        ws.close();
      });
    },
  };
}

async function* streamPieces(text: string, size = 15): AsyncIterable<string> {
  for (let i = 0; i < text.length; i += size) {
    yield text.slice(i, i + size);
  }
}

describe('WebSocketSpaAdapter: 90/10 Streaming, Temporal Fog of War, Whisper Scoping & F5 Hydration (EVAL-11)', () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanupFns.length > 0) {
      const fn = cleanupFns.pop();
      if (fn) {
        await fn();
      }
    }
  });

  it('enforces Temporal Fog of War, 90/10 per-player isolation, sub-locale whispers, and F5 reconnect hydration', async () => {
    const chronicle = new InMemoryChronicleRepository();
    const adapter = new WebSocketSpaAdapter({ port: 0, chronicleRepository: chronicle });
    await adapter.start(async () => undefined);
    cleanupFns.push(() => adapter.stop());

    const room = new AdaptiveRoomActor({
      roomId: 'rm_guild_hall',
      locationTitle: 'Ashveil Ledger Guildhall',
      mutabilityZone: 'CORE_HUB',
      baseSensoryProse: 'Tall windows overlook the rain-slick harbor while candelabras light oak tables.',
      initialRoomSeq: 39,
      onBatchCommit: async () => undefined,
    });
    cleanupFns.push(() => room.shutdownAndFlush());

    // Connect P1 & P2 and enter guildhall (seq 40, 41)
    const c1 = await connectClient(adapter.getUrl());
    const c2 = await connectClient(adapter.getUrl());
    cleanupFns.push(() => c1.close(), () => c2.close());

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

    // Event at room_seq = 42: 90% public + P1 private + P2 private
    room.applyAmbientFlagMutation({ scorch_marks: true });
    const rawNarration = [
      '---PUBLIC---',
      'Kael springs upward off the oak boards, scorching twin dark marks beneath his boots as tallow candles gutter.',
      '---PRIVATE:p1---',
      'Your ankles sear with internal heat after forcing raw mana past narrow channels.',
      '---PRIVATE:p2---',
      'Through mana-attuned eyes you spot pale energy motes scattering from Kael’s boots.',
      '---END---',
    ].join('\n');

    const fanOut = await adapter.fanOutScopedStream({
      roomId: 'rm_guild_hall',
      roomSeq: 42,
      tickBatchId: 'batch_42',
      publicRecipientIds: room.getPresentPlayerIdsAtSeq(42),
      rawNarratorStream: streamPieces(rawNarration, 11),
    });

    expect(fanOut.ttftMs).toBeLessThan(1000);
    expect(isPureDiegeticProse(fanOut.publicProse)).toBe(true);
    expect(chronicle.getPublicNarrationCount('rm_guild_hall')).toBe(1);

    await c1.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 42);
    await c2.waitForFrame((f) => f.type === 'cue.private' && f.roomSeq === 42);

    // Verify P1 did NOT receive P2's private cue and vice versa
    const p1AllText = JSON.stringify(c1.frames);
    const p2AllText = JSON.stringify(c2.frames);
    expect(p1AllText).toContain('Your ankles sear');
    expect(p1AllText).not.toContain('Through mana-attuned eyes');
    expect(p2AllText).toContain('Through mana-attuned eyes');
    expect(p2AllText).not.toContain('Your ankles sear');

    // Whisper between P1 & P2 in `dark_corner` at room_seq = 42
    const whisperScope = room.resolveWhisperScope({
      senderPlayerId: 'p1',
      targetPlayerIds: ['p2'],
    });
    await adapter.deliverWhisper({
      roomId: 'rm_guild_hall',
      roomSeq: 42,
      subLocaleTag: whisperScope.subLocaleTag,
      whisperRecipientIds: whisperScope.whisperRecipientIds,
      whisperProse: 'Kael whispers in the dark corner: "Tonight we take the Red Ash ledger."',
    });

    await c1.waitForFrame((f) => f.type === 'cue.private' && f.kind === 'WHISPER_EXCHANGE');
    await c2.waitForFrame((f) => f.type === 'cue.private' && f.kind === 'WHISPER_EXCHANGE');

    // Now P3 connects and enters guildhall AFTER seq 42 (at bar_counter)
    const c3 = await connectClient(adapter.getUrl());
    cleanupFns.push(() => c3.close());
    c3.send({ type: 'auth.hello', playerId: 'p3', characterName: 'Orin' });
    await c3.waitForFrame((f) => f.type === 'auth.welcome');

    // Sync room seq to 42 first so P3 enters at 43
    const enter3 = await room.notifyPlayerEntered('p3', {
      subLocaleTag: 'bar_counter',
      displayName: 'Orin',
    });
    // Ensure entrySeq > 42
    const p3JoinedSeq = Math.max(43, enter3.joinedSeq);
    await adapter.deliverPrivateEntry({
      playerId: 'p3',
      roomId: 'rm_guild_hall',
      roomSeq: p3JoinedSeq,
      entryKind: 'ROOM_ENTRY_SNAPSHOT',
      locationTitle: 'Ashveil Ledger Guildhall',
      proseText: enter3.entrySnapshotProse!,
      snapshot: enter3.entrySnapshot,
    });

    const p3SnapFrame = await c3.waitForFrame((f) => f.type === 'room.entry_snapshot');
    expect(p3SnapFrame.type).toBe('room.entry_snapshot');
    if (p3SnapFrame.type === 'room.entry_snapshot') {
      expect(p3SnapFrame.prose).toContain('scorch');
      expect(p3SnapFrame.prose).not.toContain('Red Ash ledger');
      expect(p3SnapFrame.prose).not.toContain('ankles sear');
    }

    // Another whisper between P1 & P2 in `dark_corner` while P3 is at `bar_counter`
    const whisperScopeAfterP3 = room.resolveWhisperScope({
      senderPlayerId: 'p1',
      targetPlayerIds: ['p2'],
    });
    expect(whisperScopeAfterP3.silentExcludedIds).toContain('p3');
    await adapter.deliverWhisper({
      roomId: 'rm_guild_hall',
      roomSeq: p3JoinedSeq + 1,
      subLocaleTag: 'dark_corner',
      whisperRecipientIds: whisperScopeAfterP3.whisperRecipientIds,
      whisperProse: 'Veyra murmurs back: "The Directorate seal is already cracked."',
    });

    // F5 / Reconnect Simulation: P3 reconnects and requests full chronicle from cursor 0
    await c3.close();
    const c3Reconnected = await connectClient(adapter.getUrl());
    cleanupFns.push(() => c3Reconnected.close());
    c3Reconnected.send({
      type: 'auth.hello',
      playerId: 'p3',
      characterName: 'Orin',
      lastCursorId: 0,
    });

    const syncFrame = await c3Reconnected.waitForFrame((f) => f.type === 'chronicle.sync_response');
    expect(syncFrame.type).toBe('chronicle.sync_response');
    if (syncFrame.type === 'chronicle.sync_response') {
      // P3 sees ONLY the RoomEntrySnapshot at >= 43; ZERO prior seq <= 42 messages, ZERO private cues, ZERO whispers!
      expect(syncFrame.entries).toHaveLength(1);
      expect(syncFrame.entries[0]?.kind).toBe('ROOM_ENTRY_SNAPSHOT');
      expect(syncFrame.entries[0]?.roomSeq).toBeGreaterThanOrEqual(43);
      const serialized = JSON.stringify(syncFrame.entries);
      expect(serialized).not.toContain('ankles sear');
      expect(serialized).not.toContain('mana-attuned eyes');
      expect(serialized).not.toContain('Red Ash ledger');
      expect(serialized).not.toContain('Directorate seal');
    }

    // P1 also reconnects and verifies exact personal history hydration via `hydrate_chronicle`
    c1.send({ type: 'hydrate_chronicle', afterCursorId: 0, limit: 50 });
    const p1Hydrate = await c1.waitForFrame((f) => f.type === 'hydrate_chronicle');
    expect(p1Hydrate.type).toBe('hydrate_chronicle');
    if (p1Hydrate.type === 'hydrate_chronicle') {
      const serialized = JSON.stringify(p1Hydrate.entries);
      expect(serialized).toContain('Kael springs upward');
      expect(serialized).toContain('Your ankles sear');
      expect(serialized).toContain('Red Ash ledger');
      expect(serialized).not.toContain('Through mana-attuned eyes');
    }
  });

  it('runs full PjowGameServer with invite key gating, diegetic onboarding, and live 90/10 streaming', async () => {
    const inviteKeys = new InviteKeyValidator([{ key: 'ALPHA-ASH-01', maxUses: 2 }]);
    const server = new PjowGameServer({
      port: 0,
      inviteKeyValidator: inviteKeys,
    });
    const { url } = await server.start();
    cleanupFns.push(() => server.stop());

    // Invalid invite key rejected diegetically
    const badClient = await connectClient(url);
    cleanupFns.push(() => badClient.close());
    badClient.send({ type: 'auth.hello', inviteKey: 'WRONG-KEY', playerId: 'bad1' });
    const errFrame = await badClient.waitForFrame((f) => f.type === 'error.diegetic');
    expect(errFrame.type).toBe('error.diegetic');

    // Valid invite key gets welcome + pure-prose opening hook
    const client = await connectClient(url);
    cleanupFns.push(() => client.close());
    client.send({
      type: 'auth.hello',
      inviteKey: 'ALPHA-ASH-01',
      playerId: 'kael_alpha',
      characterName: 'Kael',
      originHookId: 'cinderport_blood_debt',
    });

    const welcome = await client.waitForFrame((f) => f.type === 'auth.welcome');
    expect(welcome.type).toBe('auth.welcome');
    if (welcome.type === 'auth.welcome') {
      expect(welcome.onboardingRequired).toBe(true);
      expect(welcome.originHooks?.length).toBeGreaterThanOrEqual(4);
    }

    const openingSnapshot = await client.waitForFrame((f) => f.type === 'room.entry_snapshot');
    expect(openingSnapshot.type).toBe('room.entry_snapshot');
    if (openingSnapshot.type === 'room.entry_snapshot') {
      expect(openingSnapshot.prose).toContain('Cinderport');
      expect(isPureDiegeticProse(openingSnapshot.prose)).toBe(true);
    }

    // Player replies in pure natural prose -> triggers silent profile extraction + 90/10 stream
    client.send({
      type: 'action.submit',
      clientMessageId: 'msg-onboard-1',
      text: 'I pull my hood low as a fugitive alchemist and crouch beside the leaking violet crate with my dagger ready.',
    });

    const streamEnd = await client.waitForFrame((f) => f.type === 'scene.stream.end');
    expect(streamEnd.type).toBe('scene.stream.end');
    const deltas = client.frames
      .filter((f): f is Extract<ServerFrame, { type: 'scene.stream.delta' }> => f.type === 'scene.stream.delta')
      .map((f) => f.delta)
      .join('');
    expect(deltas.length).toBeGreaterThan(20);
    expect(isPureDiegeticProse(deltas)).toBe(true);
  });
});
