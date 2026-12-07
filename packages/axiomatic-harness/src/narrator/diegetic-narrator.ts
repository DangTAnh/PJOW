import type {
  CacheSegment,
  LlmClient,
  LlmStreamChunk,
  LlmUsageReceipt,
} from '@pjow/shared-contracts';

/* -------------------------------------------------------------------------- */
/* 90/10 Delimited Stream Demux Parser (24-char Lookahead — Zero Leak)        */
/* -------------------------------------------------------------------------- */

export type DemuxEvent =
  | { readonly channel: 'PUBLIC'; readonly delta: string }
  | { readonly channel: 'PRIVATE'; readonly playerId: string; readonly delta: string }
  | { readonly channel: 'DONE' };

export const NARRATOR_PUBLIC_DELIMITER = '---PUBLIC---';
export const NARRATOR_PRIVATE_PREFIX = '---PRIVATE:';
export const NARRATOR_END_DELIMITER = '---END---';
export const DEMUX_LOOKAHEAD_CHARS = 24;

type ParserMode =
  | { kind: 'BEFORE_HEADER' }
  | { kind: 'PUBLIC' }
  | { kind: 'PRIVATE'; playerId: string }
  | { kind: 'ENDED' };

/**
 * Streaming demultiplexer for the 1-call 90/10 Narrator protocol:
 *   ---PUBLIC---
 *   <shared scene streamed live to present_player_ids>
 *   ---PRIVATE:<player_id>---
 *   <targeted private cue routed only to player_id>
 *   ---END---
 *
 * Uses a lookahead buffer (>= 24 chars, dynamically guarding any trailing `---` marker)
 * so arbitrarily split chunks (1-char, 5-char, 24-char) NEVER leak raw delimiters to WebSockets.
 */
export class DelimitedStreamDemuxer {
  private buffer = '';
  private mode: ParserMode = { kind: 'BEFORE_HEADER' };
  private readonly allowedRecipients?: ReadonlySet<string>;
  private readonly lookaheadChars: number;
  private emittedDone = false;

  constructor(options?: {
    readonly allowedRecipients?: ReadonlySet<string>;
    readonly lookaheadChars?: number;
  }) {
    this.allowedRecipients = options?.allowedRecipients;
    this.lookaheadChars = Math.max(DEMUX_LOOKAHEAD_CHARS, options?.lookaheadChars ?? DEMUX_LOOKAHEAD_CHARS);
  }

  push(chunk: string): DemuxEvent[] {
    if (this.mode.kind === 'ENDED' || chunk.length === 0) {
      return [];
    }
    this.buffer += chunk;
    return this.drain(false);
  }

  flush(): DemuxEvent[] {
    const events = this.drain(true);
    if (!this.emittedDone) {
      this.emittedDone = true;
      this.mode = { kind: 'ENDED' };
      events.push({ channel: 'DONE' });
    }
    return events;
  }

  private drain(isFinal: boolean): DemuxEvent[] {
    const out: DemuxEvent[] = [];

    while (this.buffer.length > 0 && this.mode.kind !== 'ENDED') {
      // Find next complete delimiter token anywhere in buffer
      const nextToken = this.findNextCompleteDelimiter(this.buffer);

      if (nextToken) {
        const beforeText = this.buffer.slice(0, nextToken.index);
        this.emitText(out, beforeText);
        this.buffer = this.buffer.slice(nextToken.index + nextToken.length);
        // Strip single leading newline right after a delimiter
        if (this.buffer.startsWith('\r\n')) {
          this.buffer = this.buffer.slice(2);
        } else if (this.buffer.startsWith('\n')) {
          this.buffer = this.buffer.slice(1);
        }

        if (nextToken.kind === 'PUBLIC') {
          this.mode = { kind: 'PUBLIC' };
        } else if (nextToken.kind === 'PRIVATE') {
          this.mode = { kind: 'PRIVATE', playerId: nextToken.playerId };
        } else {
          this.mode = { kind: 'ENDED' };
          this.buffer = '';
          if (!this.emittedDone) {
            this.emittedDone = true;
            out.push({ channel: 'DONE' });
          }
          break;
        }
        continue;
      }

      if (isFinal) {
        // Flush whatever remains safely
        if (this.mode.kind === 'BEFORE_HEADER') {
          // Graceful fallback if narrator omitted ---PUBLIC--- header completely
          this.mode = { kind: 'PUBLIC' };
        }
        this.emitText(out, this.buffer);
        this.buffer = '';
        break;
      }

      // No complete delimiter yet: compute safe emission cutoff respecting lookahead & partial delimiter prefix
      if (this.mode.kind === 'BEFORE_HEADER') {
        // Wait until header arrives unless buffer grows large with no leading '-'
        const trimmedStart = this.buffer.trimStart();
        if (trimmedStart.length > this.lookaheadChars && !trimmedStart.startsWith('-')) {
          this.mode = { kind: 'PUBLIC' };
          continue;
        }
        break;
      }

      // Hold back from the earliest potential `---` marker (handles long player UUIDs inside `---PRIVATE:<uuid>---`)
      const potentialDelimIdx = this.findEarliestPotentialDelimiterStart(this.buffer);
      const lookaheadCutoff = Math.max(0, this.buffer.length - this.lookaheadChars);
      const safeCutoff =
        potentialDelimIdx === -1
          ? lookaheadCutoff
          : Math.min(lookaheadCutoff, potentialDelimIdx);

      if (safeCutoff <= 0) {
        break;
      }

      const safeText = this.buffer.slice(0, safeCutoff);
      this.buffer = this.buffer.slice(safeCutoff);
      this.emitText(out, safeText);
      break;
    }

    return out;
  }

  private emitText(out: DemuxEvent[], raw: string): void {
    if (raw.length === 0) return;
    if (this.mode.kind === 'PUBLIC') {
      out.push({ channel: 'PUBLIC', delta: raw });
    } else if (this.mode.kind === 'PRIVATE') {
      if (!this.allowedRecipients || this.allowedRecipients.has(this.mode.playerId)) {
        out.push({ channel: 'PRIVATE', playerId: this.mode.playerId, delta: raw });
      }
    }
  }

  private findNextCompleteDelimiter(
    buf: string,
  ):
    | { kind: 'PUBLIC'; index: number; length: number }
    | { kind: 'PRIVATE'; playerId: string; index: number; length: number }
    | { kind: 'END'; index: number; length: number }
    | null {
    const regex = /---(PUBLIC|END|PRIVATE:([A-Za-z0-9_.:-]+))---/g;
    const match = regex.exec(buf);
    if (!match) return null;

    const full = match[0];
    const body = match[1] ?? '';
    const idx = match.index;

    if (body === 'PUBLIC') {
      return { kind: 'PUBLIC', index: idx, length: full.length };
    }
    if (body === 'END') {
      return { kind: 'END', index: idx, length: full.length };
    }
    const playerId = match[2] ?? '';
    return { kind: 'PRIVATE', playerId, index: idx, length: full.length };
  }

  private findEarliestPotentialDelimiterStart(buf: string): number {
    // Only hold back on a `-` if the suffix starting there is STILL a valid prefix
    // of `---PUBLIC---`, `---END---`, or `---PRIVATE:<id>---`.
    // Literal `---` inside prose (e.g., "Một tiếng rít --- gió thổi") will NOT match
    // and therefore NEVER stalls live streaming!
    for (let i = 0; i < buf.length; i++) {
      if (buf.charCodeAt(i) === 45 /* '-' */ && isValidDelimiterPrefix(buf.slice(i))) {
        return i;
      }
    }
    return -1;
  }
}

function isValidDelimiterPrefix(tail: string): boolean {
  if (
    NARRATOR_PUBLIC_DELIMITER.startsWith(tail) ||
    NARRATOR_END_DELIMITER.startsWith(tail) ||
    NARRATOR_PRIVATE_PREFIX.startsWith(tail)
  ) {
    return true;
  }
  if (tail.startsWith(NARRATOR_PRIVATE_PREFIX)) {
    const rest = tail.slice(NARRATOR_PRIVATE_PREFIX.length);
    return /^[A-Za-z0-9_.:-]*$/.test(rest);
  }
  return false;
}

export async function* demuxNarratorStream(
  chunks: AsyncIterable<string | LlmStreamChunk>,
  allowedRecipients?: ReadonlySet<string>,
): AsyncGenerator<DemuxEvent, void, unknown> {
  const demuxer = new DelimitedStreamDemuxer({ allowedRecipients });
  for await (const item of chunks) {
    const delta = typeof item === 'string' ? item : (item.delta ?? '');
    if (delta.length > 0) {
      for (const evt of demuxer.push(delta)) {
        yield evt;
      }
    }
  }
  for (const evt of demuxer.flush()) {
    yield evt;
  }
}

/* -------------------------------------------------------------------------- */
/* Post-Render Zero-Number-Leak Guard (PureProseSanitizer — D8)               */
/* -------------------------------------------------------------------------- */

export interface ProsePurityViolation {
  readonly rule: string;
  readonly match: string;
}

export interface ProsePurityReport {
  readonly isPure: boolean;
  readonly violations: ProsePurityViolation[];
}

const MECHANICAL_LEAK_PATTERNS: ReadonlyArray<{
  readonly rule: string;
  readonly regex: RegExp;
  readonly replacement: string;
}> = [
  {
    rule: 'STAT_ACRONYM',
    regex: /\b(HP|MP|DC|XP|ATK|DEF|AC|STR|DEX|CON|INT|WIS|CHA)\s*[:=]?\s*[+-]?\d+(\.\d+)?/gi,
    replacement: '',
  },
  {
    rule: 'DICE_NOTATION',
    regex: /\b(\d*d(4|6|8|10|12|20|100)(\s*[+-]\s*\d+)?|roll(ed)?\s+\d+)\b/gi,
    replacement: '',
  },
  {
    rule: 'HIDDEN_PHYSICS_UNIT',
    regex: /\b(\d+(\.\d+)?\s*(MP\/cm³|MP\/cm3|MP\/s|joules?|newtons?)|body_integrity|core_density|channel_tolerance|ambient_mana_density|mana_reserve|toxicity_load)\b/gi,
    replacement: '',
  },
  {
    rule: 'BLADES_META_DIAL',
    regex: /\b(Position|Effect|OutcomeTier)\s*:\s*(CONTROLLED|RISKY|DESPERATE|ZERO|LIMITED|STANDARD|GREAT|CRIT_SUCCESS|FULL_SUCCESS|PARTIAL_SUCCESS|FAILURE)\b/gi,
    replacement: '',
  },
  {
    rule: 'RAW_OUTCOME_ENUM',
    regex: /\b(CRIT_SUCCESS|FULL_SUCCESS|PARTIAL_SUCCESS|IMPOSSIBLE_HARD_FAIL|LANE_[ABC]_[A-Z_]+)\b/g,
    replacement: '',
  },
  {
    rule: 'SIGNED_NUMERIC_DELTA',
    regex: /(?:^|[\s([,])([+-]\d+(\.\d+)?)\s*(dmg|damage|integrity|hp|mp|mana|trust|fear|respect|stamina)?(?=$|[\s.,;)\]])/gi,
    replacement: ' ',
  },
  {
    rule: 'META_LEVEL_OR_CRIT',
    regex: /\b(level\s*\d+|crit(ical)?\s*(hit|success|fail)|DC\s*\d+)\b/gi,
    replacement: '',
  },
  {
    rule: 'RAW_DELIMITER_LEAK',
    regex: /---(PUBLIC|END|PRIVATE:[A-Za-z0-9_.:-]+)---/g,
    replacement: '',
  },
];

/**
 * Inspects rendered prose for any mechanical/numeric/meta-RPG leak violating D8.
 */
export function inspectProsePurity(text: string): ProsePurityReport {
  const violations: ProsePurityViolation[] = [];
  for (const p of MECHANICAL_LEAK_PATTERNS) {
    const flags = p.regex.flags.includes('g') ? p.regex.flags : `${p.regex.flags}g`;
    const copy = new RegExp(p.regex.source, flags);
    let m: RegExpExecArray | null;
    while ((m = copy.exec(text)) !== null) {
      violations.push({ rule: p.rule, match: m[0].trim() });
      if (m[0].length === 0) break;
    }
  }
  return {
    isPure: violations.length === 0,
    violations,
  };
}

/**
 * Strips any accidental mechanical/numeric leaks while preserving clean Vietnamese/English prose.
 */
export function sanitizeDiegeticProse(text: string): {
  readonly sanitized: string;
  readonly report: ProsePurityReport;
} {
  const report = inspectProsePurity(text);
  if (report.isPure) {
    return { sanitized: text.trim(), report };
  }

  let cleaned = text;
  for (const p of MECHANICAL_LEAK_PATTERNS) {
    const flags = p.regex.flags.includes('g') ? p.regex.flags : `${p.regex.flags}g`;
    cleaned = cleaned.replace(new RegExp(p.regex.source, flags), p.replacement);
  }
  cleaned = cleaned
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .trim();

  return { sanitized: cleaned, report };
}

/**
 * Streaming-safe sanitizer preserving leading/trailing whitespace between slices
 * so live WebSocket token streams never glue words together while still stripping
 * any mechanical leaks before emission.
 */
function sanitizeStreamingSlice(slice: string): string {
  let cleaned = slice;
  for (const p of MECHANICAL_LEAK_PATTERNS) {
    const flags = p.regex.flags.includes('g') ? p.regex.flags : `${p.regex.flags}g`;
    cleaned = cleaned.replace(new RegExp(p.regex.source, flags), p.replacement);
  }
  return cleaned
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}

/* -------------------------------------------------------------------------- */
/* Stage 5 Read-Only Diegetic Narrator Service                                */
/* -------------------------------------------------------------------------- */

export interface DiegeticNarrationRequest {
  readonly roomId: string;
  readonly roomSeq: number;
  readonly presentPlayerIds: readonly string[];
  readonly sceneDescription: string;
  readonly committedSummaryDiegetic: string;
  readonly privateSensationHints: Readonly<Record<string, readonly string[]>>;
  readonly systemSegments?: readonly CacheSegment[];
  readonly onEvent?: (event: DemuxEvent) => void;
}

export interface DiegeticNarrationResult {
  readonly publicProse: string;
  readonly privateCues: Record<string, string>;
  readonly purityViolations: ProsePurityViolation[];
  readonly usage: LlmUsageReceipt | null;
}

const NARRATOR_SYSTEM_SEGMENT: CacheSegment = {
  cacheKey: 'narrator:pure_diegetic_90_10:v1',
  ttl: '1h',
  content: [
    'Bạn là Người Kể Chuyện Thuần Văn Xuôi (Read-Only Diegetic Narrator) cho thế giới Gritty Dark Fantasy (M-rated).',
    'QUY TẮC BẮT BUỘC:',
    '1. TUYỆT ĐỐI KHÔNG xuất hiện bất kỳ con số cơ học, HP, MP, DC, xúc xắc, roll, Position, Effect hay tên biến kỹ thuật nào.',
    '2. Chỉ tường thuật chính xác kết quả ĐÃ XẢY RA từ bản tóm tắt đính kèm; tuyệt đối không thay đổi kết cục.',
    '3. Xuất đúng định dạng phân luồng:',
    '---PUBLIC---',
    '<Văn xuôi cảnh chung ~90% mà mọi người trong phòng nhìn/nghe thấy>',
    '---PRIVATE:<player_id>---',
    '<Cảm giác nội mạch / giác quan Mana / lời thì thầm riêng ~10% chỉ dành cho player_id đó>',
    '---END---',
  ].join('\n'),
};

export class DiegeticNarratorService {
  constructor(private readonly llmClient: Pick<LlmClient, 'streamText'>) {}

  async narrate(req: DiegeticNarrationRequest): Promise<DiegeticNarrationResult> {
    const allowedSet = new Set(req.presentPlayerIds);
    const privateLines = Object.entries(req.privateSensationHints)
      .filter(([pid, hints]) => allowedSet.has(pid) && hints.length > 0)
      .map(([pid, hints]) => `- ${pid}: ${hints.join(' | ')}`);

    const userPayload = [
      `Bối cảnh phòng: ${req.sceneDescription}`,
      `Kết cục đã chốt (Diegetic): ${req.committedSummaryDiegetic}`,
      privateLines.length > 0
        ? `Gợi ý cảm nhận riêng (chỉ phát trong ---PRIVATE:<player_id>---):\n${privateLines.join('\n')}`
        : 'Không có cảm nhận riêng tư bắt buộc.',
    ].join('\n\n');

    let usage: LlmUsageReceipt | null = null;
    const rawStream = this.llmClient.streamText({
      tier: 'FAST_WORKHORSE',
      purpose: 'stage5_diegetic_narrator_90_10',
      systemSegments: [NARRATOR_SYSTEM_SEGMENT, ...(req.systemSegments ?? [])],
      userPayload,
      temperature: 0.75,
      thinkingBudget: 0,
      allowDarkFantasyFallback: true,
    });

    async function* captureUsage(): AsyncGenerator<LlmStreamChunk, void, unknown> {
      for await (const chunk of rawStream) {
        if (chunk.usage) {
          usage = chunk.usage;
        }
        yield chunk;
      }
    }

    let rawPublic = '';
    const rawPrivates: Record<string, string> = {};

    // Per-channel lookahead sanitizer so live WebSocket `onEvent` NEVER emits
    // raw mechanical leaks (HP: 77 / DC 16 / 2d6 / Position: Desperate) across chunk boundaries.
    const SANITIZE_TAIL_GUARD = 40;
    const MULTIWORD_LEAK_STARTER =
      /(?:^|[\s([,])(HP|MP|DC|XP|ATK|DEF|AC|STR|DEX|CON|INT|WIS|CHA|Position|Effect|OutcomeTier|roll|rolled|level|crit|critical|[+-]\d+(?:\.\d+)?):?\s*$/i;
    const channelBuffers = new Map<string, string>();

    const emitSanitizedDelta = (key: string, text: string, final: boolean): void => {
      const combined = (channelBuffers.get(key) ?? '') + text;
      if (combined.length === 0) return;

      let toEmit = '';
      if (final) {
        channelBuffers.set(key, '');
        toEmit = combined;
      } else {
        const cutoff = combined.length - SANITIZE_TAIL_GUARD;
        if (cutoff <= 0) {
          channelBuffers.set(key, combined);
          return;
        }
        // Walk back to a whitespace boundary that is NOT mid-token of a multi-word leak pattern
        let splitAt = combined.lastIndexOf(' ', cutoff);
        while (splitAt > 0 && MULTIWORD_LEAK_STARTER.test(combined.slice(0, splitAt + 1))) {
          splitAt = combined.lastIndexOf(' ', splitAt - 1);
        }
        if (splitAt <= 0) {
          channelBuffers.set(key, combined);
          return;
        }
        toEmit = combined.slice(0, splitAt + 1);
        channelBuffers.set(key, combined.slice(splitAt + 1));
      }

      const cleaned = sanitizeStreamingSlice(toEmit);
      if (cleaned.length === 0) return;

      if (key === '__PUBLIC__') {
        req.onEvent?.({ channel: 'PUBLIC', delta: cleaned });
      } else {
        req.onEvent?.({ channel: 'PRIVATE', playerId: key, delta: cleaned });
      }
    };

    for await (const evt of demuxNarratorStream(captureUsage(), allowedSet)) {
      if (evt.channel === 'PUBLIC') {
        rawPublic += evt.delta;
        emitSanitizedDelta('__PUBLIC__', evt.delta, false);
      } else if (evt.channel === 'PRIVATE') {
        rawPrivates[evt.playerId] = (rawPrivates[evt.playerId] ?? '') + evt.delta;
        emitSanitizedDelta(evt.playerId, evt.delta, false);
      } else {
        for (const key of channelBuffers.keys()) {
          emitSanitizedDelta(key, '', true);
        }
        req.onEvent?.(evt);
      }
    }

    const publicClean = sanitizeDiegeticProse(rawPublic);
    const allViolations: ProsePurityViolation[] = [...publicClean.report.violations];
    const cleanPrivates: Record<string, string> = {};

    for (const [pid, text] of Object.entries(rawPrivates)) {
      const cleaned = sanitizeDiegeticProse(text);
      allViolations.push(...cleaned.report.violations);
      if (cleaned.sanitized.length > 0) {
        cleanPrivates[pid] = cleaned.sanitized;
      }
    }

    return {
      publicProse: publicClean.sanitized,
      privateCues: cleanPrivates,
      purityViolations: allViolations,
      usage,
    };
  }
}
