import type { LlmTier, LlmUsageRecord } from '@pjow/protocol';
import {
  computeCostMicroUsd,
  estimateTokens,
  isBoilerplateRefusal,
  isDeepSeekApacPeak,
  receiptToUsageRecord,
  resolveThinkingBudget,
  type LlmClient,
  type LlmProviderName,
  type LlmRequest,
  type LlmUsageReceipt,
} from './types.js';
import { deterministicUnitVector } from './single-provider-client.js';

export interface RouteTarget {
  provider: LlmProviderName;
  modelId: string;
  reason: string;
}

export interface MultiProviderRouteDecision {
  primary: RouteTarget;
  fallback: RouteTarget;
  isApacPeak: boolean;
}

export interface ProviderAdapterCall {
  provider: LlmProviderName;
  modelId: string;
  request: LlmRequest;
  thinkingBudget: number;
  isFallback: boolean;
}

export interface MultiProviderBackend {
  completeText(call: ProviderAdapterCall): Promise<{
    text: string;
    outputTokens?: number;
    thinkingTokens?: number;
    latencyMs?: number;
  }>;
  streamText?(call: ProviderAdapterCall): AsyncIterable<string>;
}

export interface MultiProviderRouterConfig {
  backend: MultiProviderBackend;
  onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  /** Prefer Groq GPT-OSS 20B for ultra-low-latency Stage-0 / Q-LLM during APAC peak. */
  preferGroqForNano?: boolean;
  /** Optional clock override for deterministic APAC peak-hour testing. */
  nowDate?: () => Date;
}

export class CommercialRefusalError extends Error {
  constructor(message = 'Commercial provider refused fictional dark fantasy content') {
    super(message);
    this.name = 'CommercialRefusalError';
  }
}

/**
 * Stage 2 (`v1+ Public MMO`) Drop-In `LlmClient` Router (Spec 03 §5.2, D2, D13):
 * - Tier-based routing across OpenAI (`gpt-5-nano`/`gpt-5-mini`), Groq (`groq-gpt-oss-20b`),
 *   Anthropic (`claude-haiku-5.5`/`claude-sonnet-5.5`), and DeepSeek (`deepseek-v4.1-flash`/`deepseek-v4-pro`).
 * - **APAC Peak-Hour Awareness:** Detects DeepSeek peak (`01:00–04:00` & `06:00–10:00 UTC` Mon–Fri)
 *   and rebalances to Haiku 5.5 / Groq; uses DeepSeek 50% off-peak rates during US/EU evenings.
 * - **Open-Weight Dark Fantasy Refusal Fallback (D2):** Automatically retries on DeepSeek V4.1-Flash /
 *   V4-Pro whenever a commercial provider throws a refusal or returns boilerplate refusal prose.
 */
export class MultiProviderRouterLlmClient implements LlmClient {
  private readonly backend: MultiProviderBackend;
  private readonly onUsage?: (record: LlmUsageRecord) => void | Promise<void>;
  private readonly preferGroqForNano: boolean;
  private readonly nowDate: () => Date;
  private readonly globalCacheKeys = new Set<string>();

  constructor(config: MultiProviderRouterConfig) {
    this.backend = config.backend;
    this.onUsage = config.onUsage;
    this.preferGroqForNano = config.preferGroqForNano ?? false;
    this.nowDate = config.nowDate ?? (() => new Date());
  }

  selectRoute(req: LlmRequest): MultiProviderRouteDecision {
    const currentDate = this.nowDate();
    const apacPeak = isDeepSeekApacPeak(currentDate);
    const tier: LlmTier = req.tier;

    if (tier === 'NANO_CLASSIFIER') {
      return {
        primary:
          this.preferGroqForNano || apacPeak
            ? { provider: 'groq', modelId: 'groq-gpt-oss-20b', reason: 'Low-TTFT nano classifier' }
            : { provider: 'openai', modelId: 'gpt-5-nano', reason: 'Ultra-low-cost nano classifier' },
        fallback: {
          provider: 'deepseek',
          modelId: 'deepseek-v4.1-flash',
          reason: 'Open-weight Dark Fantasy fallback',
        },
        isApacPeak: apacPeak,
      };
    }

    if (tier === 'FAST_WORKHORSE') {
      return {
        primary: apacPeak
          ? {
              provider: 'anthropic',
              modelId: 'claude-haiku-5.5',
              reason: 'APAC peak rebalance away from DeepSeek',
            }
          : {
              provider: 'deepseek',
              modelId: 'deepseek-v4.1-flash',
              reason: 'Off-peak DeepSeek 50% discount for 90/10 Narrator & Lane B',
            },
        fallback: {
          provider: 'deepseek',
          modelId: 'deepseek-v4.1-flash',
          reason: 'Open-weight Dark Fantasy refusal fallback',
        },
        isApacPeak: apacPeak,
      };
    }

    if (tier === 'MID_CREATIVE') {
      return {
        primary: apacPeak
          ? {
              provider: 'openai',
              modelId: 'gpt-5-mini',
              reason: 'APAC peak rebalance for Tier-2 LOD / adjudication',
            }
          : {
              provider: 'deepseek',
              modelId: 'deepseek-v4-pro',
              reason: 'Off-peak DeepSeek V4-Pro for complex adjudication',
            },
        fallback: {
          provider: 'deepseek',
          modelId: 'deepseek-v4-pro',
          reason: 'Open-weight Dark Fantasy refusal fallback',
        },
        isApacPeak: apacPeak,
      };
    }

    // FRONTIER_REASONER
    return {
      primary: {
        provider: 'anthropic',
        modelId: 'claude-sonnet-5.5',
        reason: 'Frontier reasoning for 1-of-1 DSL forging & countries',
      },
      fallback: {
        provider: 'deepseek',
        modelId: 'deepseek-v4-pro',
        reason: 'Open-weight Dark Fantasy refusal fallback',
      },
      isApacPeak: apacPeak,
    };
  }

  async completeText(req: LlmRequest): Promise<{ text: string; usage: LlmUsageReceipt }> {
    const decision = this.selectRoute(req);
    const thinkingBudget = resolveThinkingBudget(req.reasoning);
    const startMs = Date.now();
    const allowFallback = req.allowDarkFantasyFallback ?? true;

    let chosenTarget = decision.primary;
    let wasRefusalFallback = false;
    let text = '';
    let outputTokens: number | undefined;
    let thinkingTokens: number | undefined;
    let latencyMs: number | undefined;

    try {
      const primaryResult = await this.backend.completeText({
        provider: decision.primary.provider,
        modelId: decision.primary.modelId,
        request: req,
        thinkingBudget,
        isFallback: false,
      });

      if (
        allowFallback &&
        decision.primary.provider !== 'deepseek' &&
        isBoilerplateRefusal(primaryResult.text)
      ) {
        throw new CommercialRefusalError('Boilerplate refusal detected in primary response');
      }

      text = primaryResult.text;
      outputTokens = primaryResult.outputTokens;
      thinkingTokens = primaryResult.thinkingTokens;
      latencyMs = primaryResult.latencyMs;
    } catch (err) {
      const shouldFallback =
        allowFallback &&
        (err instanceof CommercialRefusalError ||
          (err instanceof Error && /refus|safety|policy|moderation/i.test(err.message)));

      if (!shouldFallback) {
        throw err;
      }

      chosenTarget = decision.fallback;
      wasRefusalFallback = true;
      const fallbackResult = await this.backend.completeText({
        provider: decision.fallback.provider,
        modelId: decision.fallback.modelId,
        request: req,
        thinkingBudget,
        isFallback: true,
      });
      text = fallbackResult.text;
      outputTokens = fallbackResult.outputTokens;
      thinkingTokens = fallbackResult.thinkingTokens;
      latencyMs = fallbackResult.latencyMs;
    }

    const tokenBreakdown = this.accountPromptTokens(req);
    const finalOutputTokens = outputTokens ?? estimateTokens(text);
    const finalThinkingTokens =
      thinkingTokens ?? (thinkingBudget > 0 ? Math.min(thinkingBudget, 800) : 0);
    const finalLatencyMs = latencyMs ?? Math.max(1, Date.now() - startMs);

    const usage: LlmUsageReceipt = {
      provider: chosenTarget.provider,
      modelId: chosenTarget.modelId,
      inputTokens: tokenBreakdown.uncachedInputTokens,
      cachedReadTokens: tokenBreakdown.cachedReadTokens,
      cacheWriteTokens: tokenBreakdown.cacheWriteTokens,
      outputTokens: finalOutputTokens,
      thinkingTokens: finalThinkingTokens,
      costMicroUsd: computeCostMicroUsd({
        modelId: chosenTarget.modelId,
        inputTokens: tokenBreakdown.uncachedInputTokens,
        cachedReadTokens: tokenBreakdown.cachedReadTokens,
        cacheWriteTokens: tokenBreakdown.cacheWriteTokens,
        outputTokens: finalOutputTokens,
        thinkingTokens: finalThinkingTokens,
        isApacPeak: decision.isApacPeak,
      }),
      latencyMs: finalLatencyMs,
      wasRefusalFallback,
    };

    await this.onUsage?.(receiptToUsageRecord(usage, req));
    return { text, usage };
  }

  async completeStructured<T>(req: LlmRequest): Promise<{ data: T; usage: LlmUsageReceipt }> {
    const { text, usage } = await this.completeText(req);
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return { data: JSON.parse(cleaned) as T, usage };
  }

  async *streamText(req: LlmRequest): AsyncIterable<{ delta?: string; usage?: LlmUsageReceipt }> {
    const decision = this.selectRoute(req);
    const thinkingBudget = resolveThinkingBudget(req.reasoning);
    const allowFallback = req.allowDarkFantasyFallback ?? true;
    const startMs = Date.now();

    // If commercial provider might refuse dark fantasy content, buffer the first ~80 chars
    // to detect refusal cleanly before flushing, or fall back seamlessly on stream error.
    let chosenTarget = decision.primary;
    let wasRefusalFallback = false;
    let totalText = '';

    const runStream = async function* (
      backend: MultiProviderBackend,
      target: RouteTarget,
      isFallback: boolean,
    ): AsyncIterable<string> {
      if (backend.streamText) {
        yield* backend.streamText({
          provider: target.provider,
          modelId: target.modelId,
          request: req,
          thinkingBudget,
          isFallback,
        });
      } else {
        const res = await backend.completeText({
          provider: target.provider,
          modelId: target.modelId,
          request: req,
          thinkingBudget,
          isFallback,
        });
        for (let i = 0; i < res.text.length; i += 20) {
          yield res.text.slice(i, i + 20);
        }
      }
    };

    try {
      let probe = '';
      let flushedProbe = false;
      for await (const chunk of runStream(this.backend, decision.primary, false)) {
        if (!flushedProbe) {
          probe += chunk;
          if (probe.length >= 64) {
            if (
              allowFallback &&
              decision.primary.provider !== 'deepseek' &&
              isBoilerplateRefusal(probe)
            ) {
              throw new CommercialRefusalError('Boilerplate refusal in stream');
            }
            flushedProbe = true;
            totalText += probe;
            yield { delta: probe };
            probe = '';
          }
        } else {
          totalText += chunk;
          yield { delta: chunk };
        }
      }
      if (!flushedProbe && probe.length > 0) {
        if (
          allowFallback &&
          decision.primary.provider !== 'deepseek' &&
          isBoilerplateRefusal(probe)
        ) {
          throw new CommercialRefusalError('Boilerplate refusal in short stream');
        }
        totalText += probe;
        yield { delta: probe };
      }
    } catch (err) {
      const shouldFallback =
        allowFallback &&
        (err instanceof CommercialRefusalError ||
          (err instanceof Error && /refus|safety|policy|moderation/i.test(err.message)));
      if (!shouldFallback) {
        throw err;
      }

      chosenTarget = decision.fallback;
      wasRefusalFallback = true;
      totalText = '';
      for await (const chunk of runStream(this.backend, decision.fallback, true)) {
        totalText += chunk;
        yield { delta: chunk };
      }
    }

    const tokenBreakdown = this.accountPromptTokens(req);
    const outputTokens = estimateTokens(totalText);
    const thinkingTokens = thinkingBudget > 0 ? Math.min(thinkingBudget, 800) : 0;
    const latencyMs = Math.max(1, Date.now() - startMs);

    const usage: LlmUsageReceipt = {
      provider: chosenTarget.provider,
      modelId: chosenTarget.modelId,
      inputTokens: tokenBreakdown.uncachedInputTokens,
      cachedReadTokens: tokenBreakdown.cachedReadTokens,
      cacheWriteTokens: tokenBreakdown.cacheWriteTokens,
      outputTokens,
      thinkingTokens,
      costMicroUsd: computeCostMicroUsd({
        modelId: chosenTarget.modelId,
        inputTokens: tokenBreakdown.uncachedInputTokens,
        cachedReadTokens: tokenBreakdown.cachedReadTokens,
        cacheWriteTokens: tokenBreakdown.cacheWriteTokens,
        outputTokens,
        thinkingTokens,
        isApacPeak: decision.isApacPeak,
      }),
      latencyMs,
      wasRefusalFallback,
    };

    await this.onUsage?.(receiptToUsageRecord(usage, req));
    yield { usage };
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => deterministicUnitVector(text, 64));
  }

  private accountPromptTokens(req: LlmRequest): {
    uncachedInputTokens: number;
    cachedReadTokens: number;
    cacheWriteTokens: number;
  } {
    let uncachedInputTokens = estimateTokens(req.userPayload);
    let cachedReadTokens = 0;
    let cacheWriteTokens = 0;

    for (let i = 0; i < req.systemSegments.length; i++) {
      const seg = req.systemSegments[i]!;
      const tokens = estimateTokens(seg.content);
      if (seg.ttl === '1h' || seg.scope === 'GLOBAL_AXIOMS' || i === 0) {
        if (this.globalCacheKeys.has(seg.cacheKey)) {
          cachedReadTokens += tokens;
        } else {
          cacheWriteTokens += tokens;
          this.globalCacheKeys.add(seg.cacheKey);
        }
      } else {
        uncachedInputTokens += tokens;
      }
    }

    return { uncachedInputTokens, cachedReadTokens, cacheWriteTokens };
  }
}
