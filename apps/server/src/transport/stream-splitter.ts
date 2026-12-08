import {
  END_STREAM_MARKER,
  PRIVATE_STREAM_MARKER_PREFIX,
  PUBLIC_STREAM_MARKER,
  STREAM_LOOKAHEAD_CHARS,
} from '@pjow/protocol';

export interface StreamSplitterCallbacks {
  onPublicDelta?: (delta: string) => void | Promise<void>;
  onPublicEnd?: (fullPublicProse: string) => void | Promise<void>;
  onPrivateDelta?: (playerId: string, delta: string) => void | Promise<void>;
  onPrivateEnd?: (playerId: string, fullPrivateProse: string) => void | Promise<void>;
}

export interface StreamSplitterOptions {
  /** Lookahead tail buffer length in characters (defaults to Spec 24 chars). */
  lookaheadChars?: number;
  /**
   * Whitelist of present player IDs allowed to receive `---PRIVATE:<id>---` cues.
   * Any hallucinated or non-present player ID is silently dropped so it never leaks.
   */
  allowedPrivatePlayerIds?: Iterable<string>;
  callbacks?: StreamSplitterCallbacks;
}

export interface StreamSplitterResult {
  publicProse: string;
  privateCuesByPlayer: Record<string, string>;
  droppedUnknownPlayerIds: string[];
}

type SplitterPhase = 'BEFORE_PUBLIC' | 'PUBLIC' | 'PRIVATE' | 'ENDED';

const NEXT_SECTION_REGEX = /---(?:PRIVATE:([a-zA-Z0-9_-]+)|END)---/;
const STRIP_LEADING_NEWLINE = /^\r?\n/;

/**
 * Checks whether a suffix of `text` could be the incomplete beginning of
 * `---PUBLIC---`, `---PRIVATE:<uuid>---`, or `---END---`.
 * Returns the earliest index in `text` that must be held back, or -1 if none.
 */
function findPartialMarkerStart(text: string): number {
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const dashIdx = text.indexOf('-', searchFrom);
    if (dashIdx === -1) {
      return -1;
    }
    const suffix = text.slice(dashIdx);
    if (isPotentialMarkerPrefix(suffix)) {
      return dashIdx;
    }
    searchFrom = dashIdx + 1;
  }
  return -1;
}

function isPotentialMarkerPrefix(suffix: string): boolean {
  if (suffix.length === 0) {
    return false;
  }
  // Prefix of `---PUBLIC---`, `---END---`, or `---PRIVATE:`
  if (
    PUBLIC_STREAM_MARKER.startsWith(suffix) ||
    END_STREAM_MARKER.startsWith(suffix) ||
    PRIVATE_STREAM_MARKER_PREFIX.startsWith(suffix)
  ) {
    return true;
  }
  // Already matched `---PRIVATE:` and currently accumulating `<uuid>` + closing `---`
  if (suffix.startsWith(PRIVATE_STREAM_MARKER_PREFIX)) {
    const rest = suffix.slice(PRIVATE_STREAM_MARKER_PREFIX.length);
    // Valid partial private marker: `[a-zA-Z0-9_-]*` optionally ending with `-` or `--`
    return /^[a-zA-Z0-9_-]*$/.test(rest) && rest.length <= 72;
  }
  return false;
}

/**
 * Real-time 90/10 Narrator Stream Demuxer (Spec 03 §4.3).
 *
 * Uses a 24-character lookahead tail buffer (plus dynamic hold on partial marker
 * prefixes) so `---PUBLIC---`, `---PRIVATE:<uuid>---`, and `---END---` delimiters
 * spanning arbitrary token chunk boundaries NEVER leak into public prose or cross
 * player boundaries.
 */
export class NarratorStreamSplitter {
  private readonly lookaheadChars: number;
  private readonly allowedPrivateIds: Set<string> | null;
  private readonly callbacks: StreamSplitterCallbacks;

  private phase: SplitterPhase = 'BEFORE_PUBLIC';
  private buffer = '';
  private publicProse = '';
  private publicEnded = false;
  private currentPrivatePlayerId: string | null = null;
  private readonly privateBuffers = new Map<string, string>();
  private readonly droppedUnknown = new Set<string>();

  constructor(options: StreamSplitterOptions = {}) {
    this.lookaheadChars = Math.max(1, options.lookaheadChars ?? STREAM_LOOKAHEAD_CHARS);
    this.allowedPrivateIds = options.allowedPrivatePlayerIds
      ? new Set(options.allowedPrivatePlayerIds)
      : null;
    this.callbacks = options.callbacks ?? {};
  }

  async push(chunk: string): Promise<void> {
    if (!chunk || this.phase === 'ENDED') {
      return;
    }
    this.buffer += chunk;
    await this.drain(false);
  }

  async finish(): Promise<StreamSplitterResult> {
    await this.drain(true);

    if (this.phase === 'PUBLIC' && !this.publicEnded) {
      await this.closePublicStream();
    } else if (this.phase === 'PRIVATE' && this.currentPrivatePlayerId !== null) {
      await this.closeCurrentPrivateStream();
    } else if (this.phase === 'BEFORE_PUBLIC' && this.buffer.length > 0) {
      // Fallback: stream had no markers at all; treat remaining clean text as public prose
      const remaining = this.buffer.trim();
      this.buffer = '';
      if (remaining.length > 0) {
        await this.emitPublicDelta(remaining);
      }
      await this.closePublicStream();
    }

    this.phase = 'ENDED';

    const privateCuesByPlayer: Record<string, string> = {};
    for (const [playerId, prose] of this.privateBuffers.entries()) {
      const cleaned = prose.trim();
      if (cleaned.length > 0) {
        privateCuesByPlayer[playerId] = cleaned;
      }
    }

    return {
      publicProse: this.publicProse.trim(),
      privateCuesByPlayer,
      droppedUnknownPlayerIds: [...this.droppedUnknown],
    };
  }

  private async drain(isFinal: boolean): Promise<void> {
    while (this.buffer.length > 0 && this.phase !== 'ENDED') {
      if (this.phase === 'BEFORE_PUBLIC') {
        const publicIdx = this.buffer.indexOf(PUBLIC_STREAM_MARKER);
        const sectionMatch = NEXT_SECTION_REGEX.exec(this.buffer);
        const sectionIdx = sectionMatch ? sectionMatch.index : -1;

        if (publicIdx !== -1 && (sectionIdx === -1 || publicIdx < sectionIdx)) {
          this.buffer = this.buffer
            .slice(publicIdx + PUBLIC_STREAM_MARKER.length)
            .replace(STRIP_LEADING_NEWLINE, '');
          this.phase = 'PUBLIC';
          continue;
        }

        if (sectionMatch && sectionIdx !== -1) {
          const leadingProse = this.buffer.slice(0, sectionIdx).trim();
          if (leadingProse.length > 0) {
            await this.emitPublicDelta(leadingProse);
            await this.closePublicStream();
          }
          await this.enterNextSection(sectionMatch);
          continue;
        }

        const partialStart = findPartialMarkerStart(this.buffer);
        if (!isFinal) {
          if (partialStart !== -1) {
            // Wait for more bytes to complete the leading marker.
            if (partialStart > 0 && this.buffer.slice(0, partialStart).trim().length > 0) {
              // Non-whitespace prose appeared before any marker: enter PUBLIC mode.
              this.phase = 'PUBLIC';
              continue;
            }
            break;
          }
          if (this.buffer.trim().length === 0) {
            break;
          }
          if (this.buffer.length >= this.lookaheadChars) {
            // Definitely not starting with `---PUBLIC---`; treat as implicit public prose.
            this.phase = 'PUBLIC';
            continue;
          }
          break;
        } else {
          // Final flush with no markers found
          this.phase = 'PUBLIC';
          continue;
        }
      }

      if (this.phase === 'PUBLIC') {
        const match = NEXT_SECTION_REGEX.exec(this.buffer);
        if (match) {
          const beforeMarker = this.buffer.slice(0, match.index).replace(/\r?\n$/, '');
          if (beforeMarker.length > 0) {
            await this.emitPublicDelta(beforeMarker);
          }
          await this.closePublicStream();
          await this.enterNextSection(match);
          continue;
        }

        if (isFinal) {
          const remaining = this.buffer.replace(/\r?\n$/, '');
          this.buffer = '';
          if (remaining.length > 0) {
            await this.emitPublicDelta(remaining);
          }
          break;
        }

        const safeEnd = this.computeSafeFlushLength(this.buffer);
        if (safeEnd > 0) {
          const safeChunk = this.buffer.slice(0, safeEnd);
          this.buffer = this.buffer.slice(safeEnd);
          await this.emitPublicDelta(safeChunk);
        }
        break;
      }

      if (this.phase === 'PRIVATE') {
        const match = NEXT_SECTION_REGEX.exec(this.buffer);
        if (match) {
          const beforeMarker = this.buffer.slice(0, match.index).replace(/\r?\n$/, '');
          if (beforeMarker.length > 0) {
            await this.emitPrivateDelta(beforeMarker);
          }
          await this.closeCurrentPrivateStream();
          await this.enterNextSection(match);
          continue;
        }

        if (isFinal) {
          const remaining = this.buffer.replace(/\r?\n$/, '');
          this.buffer = '';
          if (remaining.length > 0) {
            await this.emitPrivateDelta(remaining);
          }
          break;
        }

        const safeEnd = this.computeSafeFlushLength(this.buffer);
        if (safeEnd > 0) {
          const safeChunk = this.buffer.slice(0, safeEnd);
          this.buffer = this.buffer.slice(safeEnd);
          await this.emitPrivateDelta(safeChunk);
        }
        break;
      }
    }
  }

  private computeSafeFlushLength(buf: string): number {
    const partialStart = findPartialMarkerStart(buf);
    const lookaheadBoundary = buf.length - this.lookaheadChars;
    if (lookaheadBoundary <= 0) {
      return 0;
    }
    if (partialStart === -1) {
      return lookaheadBoundary;
    }
    return Math.max(0, Math.min(lookaheadBoundary, partialStart));
  }

  private async enterNextSection(match: RegExpExecArray): Promise<void> {
    const fullMarker = match[0];
    const targetPlayerId = match[1];
    this.buffer = this.buffer
      .slice(match.index + fullMarker.length)
      .replace(STRIP_LEADING_NEWLINE, '');

    if (fullMarker === END_STREAM_MARKER || !targetPlayerId) {
      this.currentPrivatePlayerId = null;
      this.phase = 'ENDED';
      this.buffer = '';
      return;
    }

    this.phase = 'PRIVATE';
    if (this.allowedPrivateIds && !this.allowedPrivateIds.has(targetPlayerId)) {
      this.droppedUnknown.add(targetPlayerId);
      this.currentPrivatePlayerId = null;
      return;
    }
    this.currentPrivatePlayerId = targetPlayerId;
    if (!this.privateBuffers.has(targetPlayerId)) {
      this.privateBuffers.set(targetPlayerId, '');
    }
  }

  private async emitPublicDelta(delta: string): Promise<void> {
    this.publicProse += delta;
    await this.callbacks.onPublicDelta?.(delta);
  }

  private async closePublicStream(): Promise<void> {
    if (this.publicEnded) {
      return;
    }
    this.publicEnded = true;
    await this.callbacks.onPublicEnd?.(this.publicProse.trim());
  }

  private async emitPrivateDelta(delta: string): Promise<void> {
    if (!this.currentPrivatePlayerId) {
      return;
    }
    const existing = this.privateBuffers.get(this.currentPrivatePlayerId) ?? '';
    this.privateBuffers.set(this.currentPrivatePlayerId, existing + delta);
    await this.callbacks.onPrivateDelta?.(this.currentPrivatePlayerId, delta);
  }

  private async closeCurrentPrivateStream(): Promise<void> {
    if (!this.currentPrivatePlayerId) {
      return;
    }
    const playerId = this.currentPrivatePlayerId;
    const text = (this.privateBuffers.get(playerId) ?? '').trim();
    this.currentPrivatePlayerId = null;
    if (text.length > 0) {
      await this.callbacks.onPrivateEnd?.(playerId, text);
    }
  }
}

/**
 * Convenience helper to demux an entire `AsyncIterable<string>` narrator stream
 * through `NarratorStreamSplitter`.
 */
export async function demuxNarratorStream(
  rawStream: AsyncIterable<string>,
  options: StreamSplitterOptions = {},
): Promise<StreamSplitterResult> {
  const splitter = new NarratorStreamSplitter(options);
  for await (const chunk of rawStream) {
    await splitter.push(chunk);
  }
  return splitter.finish();
}
