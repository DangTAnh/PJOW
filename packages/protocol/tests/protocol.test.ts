import { describe, expect, it } from 'vitest';
import {
  ClientFrameSchema,
  END_STREAM_MARKER,
  EVAL_IDS,
  MILESTONE_IDS,
  MUTABILITY_ZONES,
  PRECEDENT_STATUSES,
  PRIVATE_MARKER_REGEX,
  PUBLIC_STREAM_MARKER,
  ROOM_ACTOR_MODES,
  STREAM_CHANNELS,
  STREAM_LOOKAHEAD_CHARS,
  ServerFrameSchema,
  StateDiffPatchSchema,
  UNIQUE_STATES,
  VERDICT_LANES,
  findProseNumberLeaks,
  formatPrivateMarker,
  isPureDiegeticProse,
  parseClientFrame,
  parseServerFrame,
} from '../src/index.js';

describe('@pjow/protocol canonical contracts', () => {
  it('exposes all canonical enums matching Spec Part 3 & 4', () => {
    expect(MUTABILITY_ZONES).toEqual(['CORE_HUB', 'CIVILIZED_FRONTIER', 'LAWLESS_WILDERNESS']);
    expect(VERDICT_LANES).toEqual([
      'LANE_A_DETERMINISTIC',
      'LANE_B_SOCIAL',
      'LANE_C_NEURO_SYMBOLIC',
    ]);
    expect(UNIQUE_STATES).toHaveLength(6);
    expect(PRECEDENT_STATUSES).toHaveLength(5);
    expect(ROOM_ACTOR_MODES).toEqual(['SOLO_FIFO', 'ADAPTIVE_BATCH', 'TACTICAL_ROUND']);
    expect(STREAM_CHANNELS).toEqual(['PUBLIC', 'PRIVATE', 'WHISPER', 'SYSTEM']);
    expect(MILESTONE_IDS).toEqual(['M0', 'M1', 'M2', 'M3', 'M4', 'M5']);
    expect(EVAL_IDS).toHaveLength(11);
    expect(EVAL_IDS[0]).toBe('EVAL-01');
    expect(EVAL_IDS[10]).toBe('EVAL-11');
  });

  it('validates client and server WebSocket frames via Zod', () => {
    const auth = parseClientFrame({
      type: 'auth.hello',
      inviteKey: 'ASHVEIL-ALPHA-001',
      lastCursorId: 42,
    });
    expect(auth.success).toBe(true);

    const action = parseClientFrame({
      type: 'action.submit',
      clientMessageId: '11111111-1111-4111-8111-111111111111',
      text: 'I step toward the oil lantern and steady my blade.',
      subLocaleTag: 'hearth_corner',
    });
    expect(action.success).toBe(true);

    const whisper = parseClientFrame({
      type: 'whisper.intent',
      clientMessageId: 'msg-2',
      targetPlayerIds: ['player-2'],
      subLocaleTag: 'dark_corner',
      text: 'Meet me behind the tannery at midnight.',
    });
    expect(whisper.success).toBe(true);

    const hydrateReq = ClientFrameSchema.safeParse({
      type: 'hydrate_chronicle',
      afterCursorId: 100,
      limit: 25,
    });
    expect(hydrateReq.success).toBe(true);

    const snapshot = parseServerFrame({
      type: 'room.entry_snapshot',
      cursorId: 43,
      roomSeq: 43,
      locationTitle: 'Dry Bone Main Hall',
      prose: 'Acrid oil smoke curls across the splintered oak beams.',
    });
    expect(snapshot.success).toBe(true);

    const publicChunk = ServerFrameSchema.safeParse({
      type: 'public_chunk',
      streamId: 'str-1',
      roomSeq: 42,
      delta: 'Ash drifts across the tavern floor.',
    });
    expect(publicChunk.success).toBe(true);

    const privateChunk = ServerFrameSchema.safeParse({
      type: 'private_chunk',
      streamId: 'str-1',
      roomSeq: 42,
      kind: 'PRIVATE_CUE',
      delta: 'Your ankles burn with a sharp iron heat.',
    });
    expect(privateChunk.success).toBe(true);

    const endFrame = ServerFrameSchema.safeParse({
      type: 'stream_end',
      streamId: 'str-1',
      cursorId: 99,
      roomSeq: 42,
    });
    expect(endFrame.success).toBe(true);

    const badAction = parseClientFrame({
      type: 'action.submit',
      clientMessageId: 'msg-bad',
      text: '',
    });
    expect(badAction.success).toBe(false);
  });

  it('validates 90/10 stream markers and Pure Diegetic Prose zero-number-leak guard', () => {
    expect(PUBLIC_STREAM_MARKER).toBe('---PUBLIC---');
    expect(END_STREAM_MARKER).toBe('---END---');
    expect(STREAM_LOOKAHEAD_CHARS).toBe(24);
    const marker = formatPrivateMarker('p1_uuid');
    expect(marker).toBe('---PRIVATE:p1_uuid---');
    expect(PRIVATE_MARKER_REGEX.exec(marker)?.[1]).toBe('p1_uuid');

    expect(
      isPureDiegeticProse(
        'Cold rain lashes the rotting pier as the hooded smuggler eyes your scarred cheek.',
      ),
    ).toBe(true);

    const leaks = findProseNumberLeaks(
      'You take -18 HP damage (82/100) after failing DC 15 with a 2d6 Roll: 4.',
    );
    expect(leaks.length).toBeGreaterThanOrEqual(4);
    expect(isPureDiegeticProse('{"op":"MODIFY_BODY_INTEGRITY"}')).toBe(false);
  });

  it('validates canonical StateDiffPatch ops', () => {
    const patch = StateDiffPatchSchema.safeParse({
      patchId: 'patch-1',
      roomId: 'room-1',
      expectedRoomEpoch: 42,
      lane: 'LANE_C_NEURO_SYMBOLIC',
      ops: [
        { op: 'MODIFY_MANA_RESERVE', playerId: 'p1', deltaMana: -28, deltaHeat: 14 },
        { op: 'MODIFY_BODY_INTEGRITY', entityId: 'p1', delta: -18, woundNote: 'scorched_ankles' },
        { op: 'SET_ROOM_AMBIENT_FLAG', nodeId: 'room-1', key: 'burning_staircase', value: true },
        {
          op: 'CLAIM_MANIFESTED_UNIQUE',
          uniqueId: 'u1',
          expectedVersion: 1,
          winnerPlayerId: 'p1',
        },
      ],
    });
    expect(patch.success).toBe(true);
  });
});
