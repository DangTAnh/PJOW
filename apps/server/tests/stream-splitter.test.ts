import { describe, expect, it } from 'vitest';
import { isPureDiegeticProse } from '@pjow/protocol';
import {
  demuxNarratorStream,
  NarratorStreamSplitter,
} from '../src/transport/stream-splitter.js';

async function* chunkString(full: string, chunkSize: number): AsyncIterable<string> {
  for (let i = 0; i < full.length; i += chunkSize) {
    yield full.slice(i, i + chunkSize);
  }
}

describe('NarratorStreamSplitter (24-char Lookahead 90/10 Demuxer)', () => {
  const samplePayload = [
    '---PUBLIC---',
    'A sharp crack splits the timber hall as Kaelen vaults toward the mezzanine rail, scorching twin dark hollows beneath his heels while oil flame climbs the wooden stairs.',
    '---PRIVATE:550e8400-e29b-41d4-a716-446655440001---',
    'Your ankles burn like heated iron and your chest feels hollowed out from overdrawing narrow mana channels.',
    '---PRIVATE:550e8400-e29b-41d4-a716-446655440002---',
    'Your mana-attuned sight catches pale energy motes scattering below his heels and dark green resin coating the crossbow bolt.',
    '---END---',
  ].join('\n');

  it('splits 90/10 stream cleanly across pathological 1-char, 3-char, 7-char, and 19-char boundaries with zero marker leakage', async () => {
    const p1 = '550e8400-e29b-41d4-a716-446655440001';
    const p2 = '550e8400-e29b-41d4-a716-446655440002';

    for (const chunkSize of [1, 2, 3, 5, 7, 13, 19, 24, 31, 64]) {
      const publicDeltas: string[] = [];
      let publicEndedCount = 0;

      const result = await demuxNarratorStream(chunkString(samplePayload, chunkSize), {
        lookaheadChars: 24,
        allowedPrivatePlayerIds: [p1, p2],
        callbacks: {
          onPublicDelta: (d) => {
            publicDeltas.push(d);
            // Zero delimiter fragments may ever appear in live streamed public deltas
            expect(d).not.toContain('---PUBLIC---');
            expect(d).not.toContain('---PRIVATE:');
            expect(d).not.toContain('---END---');
          },
          onPublicEnd: () => {
            publicEndedCount += 1;
          },
        },
      });

      expect(publicEndedCount).toBe(1);
      expect(publicDeltas.join('').trim()).toBe(result.publicProse);
      expect(result.publicProse).toContain('Kaelen vaults toward the mezzanine rail');
      expect(result.publicProse).not.toContain('ankles burn');
      expect(result.publicProse).not.toContain('550e8400');
      expect(isPureDiegeticProse(result.publicProse)).toBe(true);

      expect(result.privateCuesByPlayer[p1]).toContain('Your ankles burn like heated iron');
      expect(result.privateCuesByPlayer[p1]).not.toContain('crossbow bolt');
      expect(isPureDiegeticProse(result.privateCuesByPlayer[p1]!)).toBe(true);

      expect(result.privateCuesByPlayer[p2]).toContain('dark green resin coating the crossbow bolt');
      expect(result.privateCuesByPlayer[p2]).not.toContain('ankles burn');
      expect(isPureDiegeticProse(result.privateCuesByPlayer[p2]!)).toBe(true);
    }
  });

  it('streams public deltas incrementally before stream finishes while retaining 24-char lookahead tail', async () => {
    const emitted: string[] = [];
    const splitter = new NarratorStreamSplitter({
      lookaheadChars: 24,
      allowedPrivatePlayerIds: ['p1'],
      callbacks: {
        onPublicDelta: (delta) => {
          emitted.push(delta);
        },
      },
    });

    await splitter.push('---PUBLIC---\nRain drums steadily along the blackened slate roof tiles and overflows the gutters');
    // Immediately streamed everything except the 24-char lookahead tail!
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.join('')).toContain('Rain drums steadily');

    // Now feed a marker split weirdly across 4 tiny chunks
    await splitter.push('.\n--');
    await splitter.push('-PRI');
    await splitter.push('VATE:p1');
    await splitter.push('---\nCold dread tightens your throat.\n---END---');

    const final = await splitter.finish();
    expect(final.publicProse).toBe(
      'Rain drums steadily along the blackened slate roof tiles and overflows the gutters.',
    );
    expect(final.privateCuesByPlayer['p1']).toBe('Cold dread tightens your throat.');
  });

  it('drops hallucinated / unauthorized player IDs from private cues', async () => {
    const payload = [
      '---PUBLIC---',
      'Ash settles over the quiet flagstones.',
      '---PRIVATE:p1---',
      'Your blade feels cold against your palm.',
      '---PRIVATE:hallucinated_outsider_999---',
      'Secret text that must never be routed to an outsider.',
      '---END---',
    ].join('\n');

    const result = await demuxNarratorStream(chunkString(payload, 9), {
      allowedPrivatePlayerIds: ['p1'],
    });

    expect(result.privateCuesByPlayer['p1']).toBe('Your blade feels cold against your palm.');
    expect(result.privateCuesByPlayer['hallucinated_outsider_999']).toBeUndefined();
    expect(result.droppedUnknownPlayerIds).toEqual(['hallucinated_outsider_999']);
  });

  it('handles normal prose containing dashes without stalling or leaking', async () => {
    const payload =
      '---PUBLIC---\nHe paused—a long, bitter silence---before turning back toward the dark pier.\n---END---';

    const result = await demuxNarratorStream(chunkString(payload, 11));
    expect(result.publicProse).toBe(
      'He paused—a long, bitter silence---before turning back toward the dark pier.',
    );
  });
});
