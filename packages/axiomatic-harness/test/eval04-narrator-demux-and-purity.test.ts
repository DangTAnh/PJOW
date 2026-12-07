import { describe, expect, it } from 'vitest';
import type { LlmStreamChunk } from '@pjow/shared-contracts';
import {
  DelimitedStreamDemuxer,
  demuxNarratorStream,
  DiegeticNarratorService,
  inspectProsePurity,
  sanitizeDiegeticProse,
} from '../src/index.js';

function chunkString(input: string, chunkSize: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < input.length; i += chunkSize) {
    chunks.push(input.slice(i, i + chunkSize));
  }
  return chunks;
}

async function* toAsyncIterable(chunks: string[]): AsyncGenerator<string> {
  for (const c of chunks) {
    yield c;
  }
}

describe('EVAL-04: 90/10 Streaming Demux Parser & Zero-Number-Leak PureProseSanitizer', () => {
  const sampleWirePayload = [
    '---PUBLIC---',
    'Ngọn lửa bùng lên từ chiếc đèn dầu vỡ toang, bóng tối trong hội quán dạt sang hai phía khi Kael lộn nhào qua bàn gỗ.',
    '---PRIVATE:player_kael_uuid_01---',
    'Kinh mạch dưới cổ chân ngươi rát bỏng như chạm sắt nung và hơi thở khô khốc dần.',
    '---PRIVATE:player_veyra_uuid_02---',
    'Ngươi cảm nhận được làn áp suất hạt khí đột ngột nén chặt rồi tan vỡ dưới gót giày của Kael.',
    '---PRIVATE:uninvited_latecomer_03---',
    'Kẻ đến sau không được phép nhận dòng này.',
    '---END---',
  ].join('\n');

  for (const chunkSize of [1, 3, 5, 13, 24, 64]) {
    it(`demuxes ${chunkSize}-char chunks with ZERO raw delimiter leaks and strict recipient filtering`, async () => {
      const allowed = new Set(['player_kael_uuid_01', 'player_veyra_uuid_02']);
      const chunks = chunkString(sampleWirePayload, chunkSize);

      let publicOut = '';
      const privateOut: Record<string, string> = {};
      let sawDone = false;

      for await (const evt of demuxNarratorStream(toAsyncIterable(chunks), allowed)) {
        if (evt.channel === 'PUBLIC') {
          expect(evt.delta).not.toContain('---');
          publicOut += evt.delta;
        } else if (evt.channel === 'PRIVATE') {
          expect(evt.delta).not.toContain('---');
          expect(allowed.has(evt.playerId)).toBe(true);
          privateOut[evt.playerId] = (privateOut[evt.playerId] ?? '') + evt.delta;
        } else if (evt.channel === 'DONE') {
          sawDone = true;
        }
      }

      expect(sawDone).toBe(true);
      expect(publicOut.trim()).toBe(
        'Ngọn lửa bùng lên từ chiếc đèn dầu vỡ toang, bóng tối trong hội quán dạt sang hai phía khi Kael lộn nhào qua bàn gỗ.',
      );
      expect(privateOut['player_kael_uuid_01']?.trim()).toBe(
        'Kinh mạch dưới cổ chân ngươi rát bỏng như chạm sắt nung và hơi thở khô khốc dần.',
      );
      expect(privateOut['player_veyra_uuid_02']?.trim()).toBe(
        'Ngươi cảm nhận được làn áp suất hạt khí đột ngột nén chặt rồi tan vỡ dưới gót giày của Kael.',
      );
      expect(privateOut['uninvited_latecomer_03']).toBeUndefined();
      expect(publicOut).not.toContain('PRIVATE');
      expect(publicOut).not.toContain('END');
    });
  }

  it('handles adversarial delimiter splits right across `---PRIVATE:<uuid>---` boundaries', () => {
    const demuxer = new DelimitedStreamDemuxer({
      allowedRecipients: new Set(['p1']),
    });
    const adversarialChunks = [
      '--','-PUB','LIC--','-\nCảnh chung bốc cháy.','\n--','-PRI','VATE:','p1--','-\nCảm giác riêng.','\n--','-EN','D---',
    ];
    let pub = '';
    let priv = '';
    for (const c of adversarialChunks) {
      for (const evt of demuxer.push(c)) {
        if (evt.channel === 'PUBLIC') pub += evt.delta;
        if (evt.channel === 'PRIVATE') priv += evt.delta;
      }
    }
    for (const evt of demuxer.flush()) {
      if (evt.channel === 'PUBLIC') pub += evt.delta;
      if (evt.channel === 'PRIVATE') priv += evt.delta;
    }

    expect(pub.trim()).toBe('Cảnh chung bốc cháy.');
    expect(priv.trim()).toBe('Cảm giác riêng.');
  });

  it('catches and sanitizes mechanical stat/roll/unit leaks to guarantee 100% Pure Diegetic Prose', () => {
    const leaky =
      'Kael lao xuống (Position: Desperate, rolled 4 on 2d6 vs DC 16) chịu -18 damage (HP: 77, body_integrity giảm, 35 MP/cm³) trước khi gục xuống.';
    const report = inspectProsePurity(leaky);

    expect(report.isPure).toBe(false);
    const rules = new Set(report.violations.map((v) => v.rule));
    expect(rules.has('BLADES_META_DIAL')).toBe(true);
    expect(rules.has('DICE_NOTATION')).toBe(true);
    expect(rules.has('STAT_ACRONYM')).toBe(true);
    expect(rules.has('HIDDEN_PHYSICS_UNIT')).toBe(true);
    expect(rules.has('SIGNED_NUMERIC_DELTA')).toBe(true);

    const { sanitized } = sanitizeDiegeticProse(leaky);
    expect(inspectProsePurity(sanitized).isPure).toBe(true);
    expect(sanitized).not.toMatch(/\b(HP|DC|2d6|body_integrity|MP\/cm³|Desperate)\b/i);

    const cleanDarkFantasy =
      'Mùi máu tanh và tro tàn quyện đặc trong gió đêm khi lưỡi dao găm sượt qua xương sườn gã lính đánh thuê.';
    expect(inspectProsePurity(cleanDarkFantasy).isPure).toBe(true);
  });

  it('streams prose containing literal `---` live WITHOUT stalling until flush()', () => {
    const demuxer = new DelimitedStreamDemuxer();
    const emittedBeforeFlush: string[] = [];

    for (const evt of demuxer.push('---PUBLIC---\nMột tiếng rít --- gió thổi mạnh qua hành lang đá cổ xưa và phủ đầy bụi tro lạnh lẽo.')) {
      if (evt.channel === 'PUBLIC') emittedBeforeFlush.push(evt.delta);
    }

    // Must emit live prose including the literal `---` BEFORE flush() is called!
    const liveJoined = emittedBeforeFlush.join('');
    expect(liveJoined.length).toBeGreaterThan(20);
    expect(liveJoined).toContain('Một tiếng rít --- gió thổi');

    const flushed = demuxer.flush().filter((e) => e.channel === 'PUBLIC').map((e) => e.delta).join('');
    expect((liveJoined + flushed).trim()).toBe(
      'Một tiếng rít --- gió thổi mạnh qua hành lang đá cổ xưa và phủ đầy bụi tro lạnh lẽo.',
    );
  });

  it('sanitizes live WebSocket `onEvent` deltas inside DiegeticNarratorService so HP/DC never leak live', async () => {
    const leakyStreamText =
      '---PUBLIC---\nKael trượt chân trên vách đá (Position: Desperate, rolled 4 on 2d6 vs DC 16) chịu -18 damage (HP: 77) rồi ngã nhào xuống lớp sỏi lạnh.\n---PRIVATE:p1---\nCơ thể ngươi rát bỏng (body_integrity giảm mạnh).\n---END---';
    const narrator = new DiegeticNarratorService({
      async *streamText(): AsyncIterable<LlmStreamChunk> {
        for (const piece of chunkString(leakyStreamText, 11)) {
          yield { delta: piece };
        }
        yield { done: true };
      },
    });

    const livePublic: string[] = [];
    const livePrivate: string[] = [];
    const res = await narrator.narrate({
      roomId: 'room_1',
      roomSeq: 1,
      presentPlayerIds: ['p1'],
      sceneDescription: 'Vách đá',
      committedSummaryDiegetic: 'Kael ngã xuống sỏi lạnh.',
      privateSensationHints: { p1: ['Cơ thể rát bỏng.'] },
      onEvent: (evt) => {
        if (evt.channel === 'PUBLIC') livePublic.push(evt.delta);
        if (evt.channel === 'PRIVATE') livePrivate.push(evt.delta);
      },
    });

    const joinedLivePub = livePublic.join('');
    const joinedLivePriv = livePrivate.join('');
    expect(inspectProsePurity(joinedLivePub).isPure).toBe(true);
    expect(inspectProsePurity(joinedLivePriv).isPure).toBe(true);
    expect(joinedLivePub).not.toMatch(/\b(HP|DC|2d6|Desperate|rolled)\b/i);
    expect(joinedLivePriv).not.toContain('body_integrity');
    expect(res.purityViolations.length).toBeGreaterThan(0);
  });
});
