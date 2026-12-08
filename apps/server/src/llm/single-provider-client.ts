import type { LlmTier, LlmUsageRecord } from '@pjow/protocol';
import {
  computeCostMicroUsd,
  estimateTokens,
  HARD_PRICE_CLIFF_CONTEXT_TOKENS,
  receiptToUsageRecord,
  resolveThinkingBudget,
  type CacheSegment,
  type LlmClient,
  type LlmProviderName,
  type LlmRequest,
  type LlmUsageReceipt,
} from './types.js';

export type SingleProviderChoice = 'anthropic' | 'google' | 'openai';

export interface ResolvedCachePlan {
  provider: LlmProviderName;
  modelId: string;
  breakpoints: Array<{
    cacheKey: string;
    scope: 'GLOBAL_AXIOMS' | 'HOT_ROOM';
    ttl: '1h' | '5m' | 'IMPLICIT';
    cacheHit: boolean;
    tokens: number;
  }>;
  uncachedInputTokens: number;
  cachedReadTokens: number;
  cacheWriteTokens: number;
  totalPromptTokens: number;
  thinkingBudget: number;
}

export interface ProviderExecutionInput {
  provider: LlmProviderName;
  modelId: string;
  request: LlmRequest;
  cachePlan: ResolvedCachePlan;
}

export interface ProviderExecutionBackend {
  completeText(input: ProviderExecutionInput): Promise<{
    text: string;
    outputTokens?: number;
    thinkingTokens?: number;
    latencyMs?: number;
  }>;
  streamText?(input: ProviderExecutionInput): AsyncIterable<string>;
  embed?(texts: string[], modelId: string): Promise<number[][]>;
}

export interface SingleProviderLlmClientConfig {
  provider: SingleProviderChoice;
  apiKey?: string;
  /** Optional custom execution backend (defaults to deterministic offline simulation when no live transport is supplied). */
  backend?: ProviderExecutionBackend;
  /** Optional telemetry sink writing to `llm_usage_ledger`. */
  onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  /** Hot-room threshold: number of turns in 5m before enabling Breakpoint 2 (`5m` cache). Default 2 (Spec 03 §5.3). */
  hotRoomTurnThreshold?: number;
  now?: () => number;
}

const SINGLE_PROVIDER_MODELS: Record<SingleProviderChoice, Record<LlmTier, string>> = {
  anthropic: {
    NANO_CLASSIFIER: 'claude-haiku-5.5',
    FAST_WORKHORSE: 'claude-haiku-5.5',
    MID_CREATIVE: 'claude-sonnet-5.5',
    FRONTIER_REASONER: 'claude-sonnet-5.5',
  },
  google: {
    NANO_CLASSIFIER: 'gemini-2.5-flash-lite',
    FAST_WORKHORSE: 'gemini-2.5-flash-lite',
    MID_CREATIVE: 'gemini-3.8-flash',
    FRONTIER_REASONER: 'gemini-3.1-pro',
  },
  openai: {
    NANO_CLASSIFIER: 'gpt-5-nano',
    FAST_WORKHORSE: 'gpt-5-nano',
    MID_CREATIVE: 'gpt-5-mini',
    FRONTIER_REASONER: 'gpt-5-mini',
  },
};

const ONE_HOUR_MS = 60 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;

/**
 * Stage 1 (`v0.1 Closed Alpha`) `LlmClient` supporting Anthropic / Google / OpenAI
 * with:
 * - **2 Prompt Cache Breakpoints:**
 *   - Breakpoint 1: Global Static Axioms (`1h` TTL on Anthropic, `IMPLICIT` on Google/OpenAI)
 *   - Breakpoint 2: Hot Room Context (`5m` TTL enabled only when room has `>= 2` turns within 5m)
 * - **Strict On-Demand Reasoning Budget:** `0` by default, clamped `500–1,500` when enabled.
 * - **Context Cliff Guard:** rejects prompts exceeding 100K tokens.
 */
export class SingleProviderLlmClient implements LlmClient {
  readonly provider: SingleProviderChoice;
  private readonly backend: ProviderExecutionBackend;
  private readonly onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  private readonly hotRoomTurnThreshold: number;
  private readonly now: () => number;

  /** Cache key -> expiration epoch ms */
  private readonly cacheEntries = new Map<string, number>();
  /** roomId -> timestamps of recent turns within last 5 minutes */
  private readonly roomTurnHistory = new Map<string, number[]>();

  constructor(config: SingleProviderLlmClientConfig) {
    this.provider = config.provider;
    this.backend = config.backend ?? createDefaultOfflineBackend(config.provider);
    this.onUsage = config.onUsage;
    this.hotRoomTurnThreshold = config.hotRoomTurnThreshold ?? 2;
    this.now = config.now ?? (() => Date.now());
  }

  resolveModelForTier(tier: LlmTier): string {
    return SINGLE_PROVIDER_MODELS[this.provider][tier];
  }

  /**
   * Computes the 2-breakpoint Prompt Cache plan and enforces thinking_budget & context bounds.
   */
  planRequest(req: LlmRequest): ResolvedCachePlan {
    const modelId = this.resolveModelForTier(req.tier);
    const nowMs = this.now();
    const thinkingBudget = resolveThinkingBudget(req.reasoning);

    const roomHot = this.recordAndCheckHotRoom(req.roomId, nowMs);
    const breakpoints: ResolvedCachePlan['breakpoints'] = [];

    let cachedReadTokens = 0;
    let cacheWriteTokens = 0;
    let uncachedInputTokens = estimateTokens(req.userPayload);

    for (let idx = 0; idx < req.systemSegments.length; idx++) {
      const seg = req.systemSegments[idx]!;
      const tokens = estimateTokens(seg.content);
      const inferredScope = inferSegmentScope(seg, idx);

      if (inferredScope === 'GLOBAL_AXIOMS') {
        const effectiveTtl = this.provider === 'anthropic' ? '1h' : 'IMPLICIT';
        const expiresAt = this.cacheEntries.get(seg.cacheKey);
        const isHit = expiresAt !== undefined && expiresAt > nowMs;
        if (isHit) {
          cachedReadTokens += tokens;
        } else {
          if (effectiveTtl === '1h') {
            cacheWriteTokens += tokens;
          } else {
            uncachedInputTokens += tokens;
          }
          this.cacheEntries.set(seg.cacheKey, nowMs + ONE_HOUR_MS);
        }
        breakpoints.push({
          cacheKey: seg.cacheKey,
          scope: 'GLOBAL_AXIOMS',
          ttl: effectiveTtl,
          cacheHit: isHit,
          tokens,
        });
      } else if (inferredScope === 'HOT_ROOM' && (roomHot || seg.ttl === '5m')) {
        if (!roomHot && req.roomId) {
          // Cold room: skip explicit 5m cache write to avoid 1.25x fee waste (Spec 03 §5.3)
          uncachedInputTokens += tokens;
        } else {
          const effectiveTtl = this.provider === 'anthropic' ? '5m' : 'IMPLICIT';
          const expiresAt = this.cacheEntries.get(seg.cacheKey);
          const isHit = expiresAt !== undefined && expiresAt > nowMs;
          if (isHit) {
            cachedReadTokens += tokens;
          } else {
            if (effectiveTtl === '5m') {
              cacheWriteTokens += tokens;
            } else {
              uncachedInputTokens += tokens;
            }
            this.cacheEntries.set(seg.cacheKey, nowMs + FIVE_MINUTES_MS);
          }
          breakpoints.push({
            cacheKey: seg.cacheKey,
            scope: 'HOT_ROOM',
            ttl: effectiveTtl,
            cacheHit: isHit,
            tokens,
          });
        }
      } else {
        uncachedInputTokens += tokens;
      }
    }

    const totalPromptTokens = uncachedInputTokens + cachedReadTokens + cacheWriteTokens;
    if (totalPromptTokens > HARD_PRICE_CLIFF_CONTEXT_TOKENS) {
      throw new Error(
        `Prompt context (${totalPromptTokens} tokens) exceeds hard ceiling (${HARD_PRICE_CLIFF_CONTEXT_TOKENS} tokens)`,
      );
    }

    return {
      provider: this.provider,
      modelId,
      breakpoints,
      uncachedInputTokens,
      cachedReadTokens,
      cacheWriteTokens,
      totalPromptTokens,
      thinkingBudget,
    };
  }

  async completeText(req: LlmRequest): Promise<{ text: string; usage: LlmUsageReceipt }> {
    const startMs = this.now();
    const cachePlan = this.planRequest(req);
    const result = await this.backend.completeText({
      provider: this.provider,
      modelId: cachePlan.modelId,
      request: req,
      cachePlan,
    });

    const outputTokens = result.outputTokens ?? estimateTokens(result.text);
    const thinkingTokens =
      result.thinkingTokens ?? (cachePlan.thinkingBudget > 0 ? Math.min(cachePlan.thinkingBudget, 800) : 0);
    const latencyMs = result.latencyMs ?? Math.max(1, this.now() - startMs);

    const usage: LlmUsageReceipt = {
      provider: this.provider,
      modelId: cachePlan.modelId,
      inputTokens: cachePlan.uncachedInputTokens,
      cachedReadTokens: cachePlan.cachedReadTokens,
      cacheWriteTokens: cachePlan.cacheWriteTokens,
      outputTokens,
      thinkingTokens,
      costMicroUsd: computeCostMicroUsd({
        modelId: cachePlan.modelId,
        inputTokens: cachePlan.uncachedInputTokens,
        cachedReadTokens: cachePlan.cachedReadTokens,
        cacheWriteTokens: cachePlan.cacheWriteTokens,
        outputTokens,
        thinkingTokens,
      }),
      latencyMs,
      wasRefusalFallback: false,
    };

    await this.onUsage?.(receiptToUsageRecord(usage, req));
    return { text: result.text, usage };
  }

  async completeStructured<T>(req: LlmRequest): Promise<{ data: T; usage: LlmUsageReceipt }> {
    const { text, usage } = await this.completeText(req);
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const data = JSON.parse(cleaned) as T;
    return { data, usage };
  }

  async *streamText(req: LlmRequest): AsyncIterable<{ delta?: string; usage?: LlmUsageReceipt }> {
    const startMs = this.now();
    const cachePlan = this.planRequest(req);
    let accumulated = '';

    if (this.backend.streamText) {
      for await (const delta of this.backend.streamText({
        provider: this.provider,
        modelId: cachePlan.modelId,
        request: req,
        cachePlan,
      })) {
        accumulated += delta;
        yield { delta };
      }
    } else {
      const result = await this.backend.completeText({
        provider: this.provider,
        modelId: cachePlan.modelId,
        request: req,
        cachePlan,
      });
      accumulated = result.text;
      // Emit in realistic streaming token slices
      const sliceSize = 18;
      for (let i = 0; i < accumulated.length; i += sliceSize) {
        yield { delta: accumulated.slice(i, i + sliceSize) };
      }
    }

    const outputTokens = estimateTokens(accumulated);
    const thinkingTokens =
      cachePlan.thinkingBudget > 0 ? Math.min(cachePlan.thinkingBudget, 800) : 0;
    const latencyMs = Math.max(1, this.now() - startMs);

    const usage: LlmUsageReceipt = {
      provider: this.provider,
      modelId: cachePlan.modelId,
      inputTokens: cachePlan.uncachedInputTokens,
      cachedReadTokens: cachePlan.cachedReadTokens,
      cacheWriteTokens: cachePlan.cacheWriteTokens,
      outputTokens,
      thinkingTokens,
      costMicroUsd: computeCostMicroUsd({
        modelId: cachePlan.modelId,
        inputTokens: cachePlan.uncachedInputTokens,
        cachedReadTokens: cachePlan.cachedReadTokens,
        cacheWriteTokens: cachePlan.cacheWriteTokens,
        outputTokens,
        thinkingTokens,
      }),
      latencyMs,
      wasRefusalFallback: false,
    };

    await this.onUsage?.(receiptToUsageRecord(usage, req));
    yield { usage };
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (this.backend.embed) {
      return this.backend.embed(texts, 'text-embedding-3-small');
    }
    return texts.map((text) => deterministicUnitVector(text, 64));
  }

  private recordAndCheckHotRoom(roomId: string | undefined, nowMs: number): boolean {
    if (!roomId) {
      return false;
    }
    const cutoff = nowMs - FIVE_MINUTES_MS;
    const recent = (this.roomTurnHistory.get(roomId) ?? []).filter((ts) => ts >= cutoff);
    recent.push(nowMs);
    this.roomTurnHistory.set(roomId, recent);
    return recent.length >= this.hotRoomTurnThreshold;
  }
}

function inferSegmentScope(
  segment: CacheSegment,
  index: number,
): 'GLOBAL_AXIOMS' | 'HOT_ROOM' | 'DYNAMIC_TAIL' {
  if (segment.scope) {
    return segment.scope;
  }
  if (segment.ttl === '1h' || index === 0) {
    return 'GLOBAL_AXIOMS';
  }
  if (segment.ttl === '5m' || index === 1) {
    return 'HOT_ROOM';
  }
  return 'DYNAMIC_TAIL';
}

export function deterministicUnitVector(text: string, dimensions = 64): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
    const idx = Math.abs(hash) % dimensions;
    vec[idx] = (vec[idx] ?? 0) + ((hash & 0xff) / 128 - 1);
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function createDefaultOfflineBackend(_provider: SingleProviderChoice): ProviderExecutionBackend {
  return {
    async completeText(input) {
      if (input.request.jsonSchema) {
        return {
          text: JSON.stringify({
            intent: 'ACTION_ATTEMPT',
            summary: input.request.userPayload.slice(0, 120),
          }),
          latencyMs: 12,
        };
      }
      const players = input.request.presentPlayerIds ?? [];
      const privateSection = players
        .map(
          (id) =>
            `\n---PRIVATE:${id}---\nA cold prickle runs along your forearms as the damp draft shifts across the flagstones.`,
        )
        .join('');
      return {
        text: `---PUBLIC---\nLanternlight shivers across the rain-dark timber as ash drifts slowly toward the scarred floorboards. Every breath hangs pale in the chill air while shadows watch from the rafters.${privateSection}\n---END---`,
        latencyMs: 18,
      };
    },
  };
}
