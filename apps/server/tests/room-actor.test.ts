import { describe, expect, it, vi } from 'vitest';
import { isPureDiegeticProse } from '@pjow/protocol';
import { AdaptiveRoomActor, type CommittedTickBatch } from '../src/room/room-actor.js';

describe('AdaptiveRoomActor & Temporal Presence Concurrency (D9)', () => {
  it('executes SOLO_FIFO immediately with 0ms batch wait', async () => {
    const commits: CommittedTickBatch[] = [];
    const actor = new AdaptiveRoomActor({
      roomId: 'rm_pier_landing',
      locationTitle: 'Mist-Shrouded Pier',
      mutabilityZone: 'CORE_HUB',
      baseSensoryProse: 'Rain lashes the pilings.',
      onBatchCommit: async (batch) => {
        commits.push(batch);
        return { mutatedPhysicalState: true };
      },
    });

    const entry = await actor.notifyPlayerEntered('p1', { displayName: 'Kael' });
    expect(entry.joinedSeq).toBe(1);
    expect(actor.getMode()).toBe('SOLO_FIFO');

    await actor.enqueueAction({
      actionId: 'a1',
      playerId: 'p1',
      rawText: 'I step toward the leaking crate.',
      receivedAtMs: Date.now(),
      isHiddenIntent: false,
    });

    expect(commits).toHaveLength(1);
    expect(commits[0]?.mode).toBe('SOLO_FIFO');
    expect(commits[0]?.batchWaitMs).toBe(0);
    expect(commits[0]?.roomSeq).toBe(2);
    expect(commits[0]?.presentPlayerIds).toEqual(['p1']);
    await actor.shutdownAndFlush();
  });

  it('batches multi-player actions in ADAPTIVE_BATCH and early-flushes when all active players submit', async () => {
    const commits: CommittedTickBatch[] = [];
    const actor = new AdaptiveRoomActor({
      roomId: 'rm_dry_bone_main_hall',
      locationTitle: 'Dry Bone Main Hall',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      baseSensoryProse: 'Sour ale hangs in the arid air.',
      initialRoomSeq: 40,
      adaptiveBatchWindowMs: 3000,
      onBatchCommit: async (batch) => {
        commits.push(batch);
        return { mutatedPhysicalState: true };
      },
    });

    const p1Enter = await actor.notifyPlayerEntered('p1', { displayName: 'Kael' });
    const p2Enter = await actor.notifyPlayerEntered('p2', { displayName: 'Veyra' });
    expect(p1Enter.joinedSeq).toBe(41);
    expect(p2Enter.joinedSeq).toBe(42);
    expect(actor.getMode()).toBe('ADAPTIVE_BATCH');

    await actor.enqueueAction({
      actionId: 'act1',
      playerId: 'p1',
      rawText: 'I compress mana under my boots and vault up!',
      receivedAtMs: Date.now(),
      isHiddenIntent: false,
    });
    // Still collecting while waiting for p2
    expect(commits).toHaveLength(0);
    expect(actor.getState()).toBe('COLLECTING_WINDOW');

    // Second active occupant submits -> triggers immediate Early-Flush without waiting 3s!
    await actor.enqueueAction({
      actionId: 'act2',
      playerId: 'p2',
      rawText: 'I kick the oil lantern toward the wooden stairs!',
      receivedAtMs: Date.now(),
      isHiddenIntent: false,
    });
    await actor.flushNow();

    expect(commits).toHaveLength(1);
    expect(commits[0]?.mode).toBe('ADAPTIVE_BATCH');
    expect(commits[0]?.earlyFlushed).toBe(true);
    expect(commits[0]?.actions.map((a) => a.playerId)).toEqual(['p1', 'p2']);
    expect(commits[0]?.roomSeq).toBe(43);
    expect(commits[0]?.batchWaitMs).toBeLessThan(1000);
    await actor.shutdownAndFlush();
  });

  it('holds hidden intents during TACTICAL_ROUND until all combatants lock in or window expires', async () => {
    vi.useFakeTimers();
    try {
      const commits: CommittedTickBatch[] = [];
      const actor = new AdaptiveRoomActor({
        roomId: 'rm_siege_gate',
        locationTitle: 'Red Ash Palisade Gate',
        mutabilityZone: 'LAWLESS_WILDERNESS',
        baseSensoryProse: 'Torches flare along the timber palisade.',
        tacticalRoundWindowMs: 12_000,
        onBatchCommit: async (batch) => {
          commits.push(batch);
        },
      });

      await actor.notifyPlayerEntered('p1');
      await actor.notifyPlayerEntered('p2');
      await actor.notifyPlayerEntered('p3');

      actor.triggerTacticalRound(['p1', 'p2'], 10_000);
      expect(actor.getMode()).toBe('TACTICAL_ROUND');
      expect(actor.getState()).toBe('TACTICAL_ROUND');

      await actor.enqueueAction({
        actionId: 't1',
        playerId: 'p1',
        rawText: 'I feint left and thrust for the wrist.',
        receivedAtMs: Date.now(),
        isHiddenIntent: false,
      });
      expect(commits).toHaveLength(0);

      // Advance 10s timer -> resolves simultaneously even if p2 timed out
      await vi.advanceTimersByTimeAsync(10_000);
      expect(commits).toHaveLength(1);
      expect(commits[0]?.mode).toBe('TACTICAL_ROUND');
      expect(commits[0]?.actions[0]?.isHiddenIntent).toBe(true);
      await actor.shutdownAndFlush();
    } finally {
      vi.useRealTimers();
    }
  });

  it('downgrades casual local chat in overcrowded CORE_HUB (>15 active) to $0 sub-locale chat', async () => {
    const commits: CommittedTickBatch[] = [];
    const localChatCalls: Array<{ playerId: string; recipients: string[] }> = [];

    const actor = new AdaptiveRoomActor({
      roomId: 'rm_taproom',
      locationTitle: 'Rusted Blade Taproom',
      mutabilityZone: 'CORE_HUB',
      baseSensoryProse: 'Peat smoke fills the room.',
      onBatchCommit: async (batch) => {
        commits.push(batch);
      },
      onCrowdLocalChat: async (action, recipients) => {
        localChatCalls.push({ playerId: action.playerId, recipients });
      },
    });

    for (let i = 1; i <= 16; i++) {
      await actor.notifyPlayerEntered(`p${i}`, {
        subLocaleTag: i <= 3 ? 'hearth_corner' : 'bar_counter',
      });
    }

    await actor.enqueueAction({
      actionId: 'chat1',
      playerId: 'p1',
      rawText: 'say "The harbor tax is bleeding us dry tonight."',
      receivedAtMs: Date.now(),
      isHiddenIntent: false,
    });

    expect(commits).toHaveLength(0);
    expect(localChatCalls).toHaveLength(1);
    expect(localChatCalls[0]?.recipients).toEqual(['p1', 'p2', 'p3']);
    await actor.shutdownAndFlush();
  });

  it('guards cross-room stale perception with diegetic hazard intercept (NO confirmation popup) and retries CAS once', async () => {
    let attempts = 0;
    const actor = new AdaptiveRoomActor({
      roomId: 'rm_dry_bone_main_hall',
      locationTitle: 'Dry Bone Main Hall',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      baseSensoryProse: 'A dim frontier hall.',
      initialEpoch: 10,
      onBatchCommit: async (_batch, attempt) => {
        attempts = attempt;
        if (attempt === 1) {
          return { epochConflict: true };
        }
        return { ambientFlagUpdates: { on_fire: true } };
      },
    });

    await actor.notifyPlayerEntered('p1');
    await actor.enqueueAction({
      actionId: 'fire1',
      playerId: 'p1',
      rawText: 'I shatter the oil lantern across the wooden stairs!',
      receivedAtMs: Date.now(),
      isHiddenIntent: false,
    });

    // Retried once on epochConflict, then mutated physical state -> epoch 10 -> 11 -> 12
    expect(attempts).toBe(2);
    expect(actor.getEpoch()).toBe(12);

    // P3 approaches from outside with stale seenRoomEpoch = 10 -> threshold hazard intercept
    const intercepted = await actor.notifyPlayerEntered('p3', {
      seenRoomEpoch: 10,
      subLocaleTag: 'bar_counter',
    });
    expect(intercepted.interceptedByHazard).toBe(true);
    expect(intercepted.hazardInterceptProse).toBeDefined();
    expect(intercepted.hazardInterceptProse).not.toMatch(/are you sure|confirm|click|button/i);
    expect(isPureDiegeticProse(intercepted.hazardInterceptProse!)).toBe(true);

    // P3 deliberately charges in anyway (`acknowledgeHazard: true`) -> enters immediately per D8
    const forced = await actor.notifyPlayerEntered('p3', {
      seenRoomEpoch: 10,
      acknowledgeHazard: true,
      subLocaleTag: 'bar_counter',
    });
    expect(forced.interceptedByHazard).toBe(false);
    expect(forced.entrySnapshot).toBeDefined();
    expect(forced.entrySnapshot?.derivedFrom.activeAmbientFlags).toContain('on_fire');
    expect(isPureDiegeticProse(forced.entrySnapshotProse!)).toBe(true);
    await actor.shutdownAndFlush();
  });

  it('enforces joinedSeq Temporal Fog of War and subLocaleTag whisper scoping', async () => {
    const actor = new AdaptiveRoomActor({
      roomId: 'rm_guild_hall',
      locationTitle: 'Ashveil Ledger Guildhall',
      mutabilityZone: 'CORE_HUB',
      baseSensoryProse: 'Iron candelabras light the ledger tables.',
      initialRoomSeq: 40,
      onBatchCommit: async () => undefined,
    });

    await actor.notifyPlayerEntered('p1', { subLocaleTag: 'dark_corner', displayName: 'Kael' }); // seq 41
    await actor.notifyPlayerEntered('p2', { subLocaleTag: 'dark_corner', displayName: 'Veyra' }); // seq 42
    await actor.notifyPlayerEntered('p3', { subLocaleTag: 'bar_counter', displayName: 'Orin' }); // seq 43
    await actor.notifyPlayerEntered('p4', {
      subLocaleTag: 'bar_counter',
      displayName: 'Lyra',
      recipientTags: ['keen_hearing'],
    }); // seq 44

    // At eventSeq = 42, only p1 and p2 were present (p3 joined at 43, p4 at 44)
    expect(actor.getPresentPlayerIdsAtSeq(42)).toEqual(['p1', 'p2']);

    // Whisper from p1 -> p2 in dark_corner
    const scope = actor.resolveWhisperScope({
      senderPlayerId: 'p1',
      targetPlayerIds: ['p2'],
    });
    expect(scope.subLocaleTag).toBe('dark_corner');
    expect(scope.whisperRecipientIds).toEqual(['p1', 'p2']);
    expect(scope.silentExcludedIds).toContain('p3');
    expect(scope.vagueObserverIds).toEqual(['p4']);
    await actor.shutdownAndFlush();
  });
});
