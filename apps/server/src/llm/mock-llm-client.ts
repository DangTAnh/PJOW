import { formatPrivateMarker, isPureDiegeticProse, PUBLIC_STREAM_MARKER, END_STREAM_MARKER } from '@pjow/protocol';
import type { LlmUsageRecord } from '@pjow/protocol';
import {
  computeCostMicroUsd,
  estimateTokens,
  receiptToUsageRecord,
  resolveThinkingBudget,
  type LlmClient,
  type LlmRequest,
  type LlmUsageReceipt,
} from './types.js';
import { deterministicUnitVector } from './single-provider-client.js';

export interface DeterministicMockLlmConfig {
  /** Simulated model ID for cost/usage accounting (defaults to `claude-haiku-5.5`). */
  modelId?: string;
  /** Chunk size when streaming text (defaults to 17 chars to naturally exercise lookahead boundaries). */
  streamChunkSize?: number;
  /** Optional simulated delay in ms per chunk (defaults to 0 for fast CI). */
  chunkDelayMs?: number;
  /** Optional telemetry sink writing to `llm_usage_ledger`. */
  onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  /** Custom prose override generator for specialized eval scenarios. */
  customProseBuilder?: (req: LlmRequest) => string;
}

/**
 * Deterministic Offline Dark Fantasy `LlmClient` Adapter for Local Dev & CI Testing.
 *
 * Always emits authentic gritty Dark Fantasy **100% Pure Diegetic Prose** (`0%` mechanical
 * numbers, verified via `isPureDiegeticProse`) formatted strictly with `---PUBLIC---`,
 * `---PRIVATE:<uuid>---`, and `---END---`.
 */
export class DeterministicDarkFantasyLlmClient implements LlmClient {
  private readonly modelId: string;
  private readonly streamChunkSize: number;
  private readonly chunkDelayMs: number;
  private readonly onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  private readonly customProseBuilder?: (req: LlmRequest) => string;
  private readonly warmCacheKeys = new Set<string>();

  public callCount = 0;

  constructor(config: DeterministicMockLlmConfig = {}) {
    this.modelId = config.modelId ?? 'claude-haiku-5.5';
    this.streamChunkSize = Math.max(1, config.streamChunkSize ?? 17);
    this.chunkDelayMs = Math.max(0, config.chunkDelayMs ?? 0);
    this.onUsage = config.onUsage;
    this.customProseBuilder = config.customProseBuilder;
  }

  async completeText(req: LlmRequest): Promise<{ text: string; usage: LlmUsageReceipt }> {
    this.callCount += 1;
    const startMs = Date.now();
    const text = req.jsonSchema
      ? this.buildStructuredJson(req)
      : (this.customProseBuilder?.(req) ?? this.buildDiegeticStreamPayload(req));

    const usage = this.buildUsage(req, text, Math.max(1, Date.now() - startMs));
    await this.onUsage?.(receiptToUsageRecord(usage, req));
    return { text, usage };
  }

  async completeStructured<T>(req: LlmRequest): Promise<{ data: T; usage: LlmUsageReceipt }> {
    const { text, usage } = await this.completeText(req);
    return { data: JSON.parse(text) as T, usage };
  }

  async *streamText(req: LlmRequest): AsyncIterable<{ delta?: string; usage?: LlmUsageReceipt }> {
    this.callCount += 1;
    const startMs = Date.now();
    const payload = this.customProseBuilder?.(req) ?? this.buildDiegeticStreamPayload(req);

    for (let i = 0; i < payload.length; i += this.streamChunkSize) {
      if (this.chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.chunkDelayMs));
      }
      yield { delta: payload.slice(i, i + this.streamChunkSize) };
    }

    const usage = this.buildUsage(req, payload, Math.max(1, Date.now() - startMs));
    await this.onUsage?.(receiptToUsageRecord(usage, req));
    yield { usage };
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => deterministicUnitVector(text, 64));
  }

  private buildStructuredJson(req: LlmRequest): string {
    return JSON.stringify({
      intent: 'DIEGETIC_ACTION',
      audienceScope: /whisper|thì thầm/i.test(req.userPayload) ? 'WHISPER_SUBGROUP' : 'ROOM_PUBLIC',
      requiresReasoning: req.reasoning.enabled,
    });
  }

  private buildDiegeticStreamPayload(req: LlmRequest): string {
    const input = req.userPayload.toLowerCase();
    const players = req.presentPlayerIds ?? [];

    let publicProse: string;
    if (/necromanc|corpse|xác chết|tử linh/i.test(input)) {
      publicProse =
        'Frost creeps across the flagstones as pale threads of mana stitch into the cooling corpse. Its jaw unhinges with a brittle snap, exhaling grave-dust and stagnant brine while nearby tallow flames dip to bruised blue.';
    } else if (/poison|venom|độc|assassin|ám sát|dagger|dao găm/i.test(input)) {
      publicProse =
        'Steel whispers free of greased leather in the dim lanternlight, coated with a slick sheen of bitter night-resin. A low gasp catches in the smoky air as dark drops spatter onto the scarred oak boards.';
    } else if (/fire|lantern|burn|đèn dầu|đốt|cháy/i.test(input)) {
      publicProse =
        'Shattered brass clatters across the dry floorboards and spilled lamp oil ignites with a hungry roar. Yellow flame climbs the timber banister, pouring oily black smoke across the rafters.';
    } else if (/mana|vault|jump|thrust|bật|nhảy|phản lực/i.test(input)) {
      publicProse =
        'A sharp crack splits the stale air as raw mana discharges beneath leather boots, scorching twin dark hollows into the dry planking. The sudden surge hurls the figure upward toward the creaking mezzanine rail before momentum gives way to gravity.';
    } else if (/interrogat|torture|tra hỏi|đòi nợ|tax|thuế/i.test(input)) {
      publicProse =
        'Cold iron scrapes across the ledger table while rain batters the leaded glass. The captive swallows hard against dry fear, eyes darting toward the sealed debt writ as every mercy slips from the chamber.';
    } else {
      publicProse =
        'Rain taps steadily against the shuttered casements while peat smoke drifts across the low oak rafters. Shadows lengthen over the worn flagstones as quiet tension gathers among those present in the hall.';
    }

    // Double-check our deterministic mock prose NEVER leaks mechanical numbers
    if (!isPureDiegeticProse(publicProse)) {
      publicProse =
        'Cold rain drums against the slate eaves while lantern flames quiver in the salt-heavy draft.';
    }

    const privateParts: string[] = [];
    for (let i = 0; i < players.length; i++) {
      const playerId = players[i]!;
      let cue: string;
      if (i === 0 && /mana|vault|thrust|bật|xả mana/i.test(input)) {
        cue =
          'Your ankles burn as though pierced by heated iron, and your chest feels hollowed out from forcing too much mana through narrow channels.';
      } else if (i === 1) {
        cue =
          'Your sharpened gaze catches a faint scatter of pale mana motes clinging to the scorched timber and the glint of dark resin along the steel.';
      } else {
        cue =
          'A sharp metallic tang settles on your tongue as the draft carries the scent of damp ash and iron filings past your collar.';
      }
      privateParts.push(`${formatPrivateMarker(playerId)}\n${cue}`);
    }

    return [
      PUBLIC_STREAM_MARKER,
      publicProse,
      ...privateParts,
      END_STREAM_MARKER,
    ].join('\n');
  }

  private buildUsage(req: LlmRequest, outputText: string, latencyMs: number): LlmUsageReceipt {
    let inputTokens = estimateTokens(req.userPayload);
    let cachedReadTokens = 0;
    let cacheWriteTokens = 0;

    for (let i = 0; i < req.systemSegments.length; i++) {
      const seg = req.systemSegments[i]!;
      const tok = estimateTokens(seg.content);
      if (seg.ttl === '1h' || seg.scope === 'GLOBAL_AXIOMS' || i === 0) {
        if (this.warmCacheKeys.has(seg.cacheKey)) {
          cachedReadTokens += tok;
        } else {
          cacheWriteTokens += tok;
          this.warmCacheKeys.add(seg.cacheKey);
        }
      } else {
        inputTokens += tok;
      }
    }

    const outputTokens = estimateTokens(outputText);
    const thinkingBudget = resolveThinkingBudget(req.reasoning);
    const thinkingTokens = thinkingBudget > 0 ? Math.min(thinkingBudget, 750) : 0;

    return {
      provider: 'mock',
      modelId: this.modelId,
      inputTokens,
      cachedReadTokens,
      cacheWriteTokens,
      outputTokens,
      thinkingTokens,
      costMicroUsd: computeCostMicroUsd({
        modelId: this.modelId,
        inputTokens,
        cachedReadTokens,
        cacheWriteTokens,
        outputTokens,
        thinkingTokens,
      }),
      latencyMs,
      wasRefusalFallback: false,
    };
  }
}
