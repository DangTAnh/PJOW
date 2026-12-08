import type { LlmTier, LlmUsageRecord } from '@pjow/protocol';

export type LlmProviderName = 'anthropic' | 'google' | 'openai' | 'deepseek' | 'groq' | 'mock';

export interface ReasoningPolicy {
  enabled: boolean;
  /**
   * MUST be 0 on routine turns (Lane B, Q-LLM, cached precedent Lane C).
   * Clamped to 500–1,500 tokens for On-Demand Reasoning on novel physics / 1-of-1 (D15).
   */
  maxThinkingTokens: number;
}

export interface CacheSegment {
  cacheKey: string;
  ttl: '5m' | '1h' | 'IMPLICIT';
  content: string;
  /** Optional segment role so the cache planner applies Breakpoint 1 (global) & Breakpoint 2 (hot room). */
  scope?: 'GLOBAL_AXIOMS' | 'HOT_ROOM' | 'DYNAMIC_TAIL';
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LlmRequest {
  tier: LlmTier;
  purpose: string;
  /** Ordered strictly from most static (Global Axioms) -> hot room -> dynamic tail. */
  systemSegments: CacheSegment[];
  userPayload: string;
  temperature: number;
  maxOutputTokens: number;
  reasoning: ReasoningPolicy;
  jsonSchema?: Record<string, unknown>;
  tools?: ToolDefinition[];
  /** Hard cap (Alpha: 1–2; North Star: 3–4). */
  maxToolRounds?: number;
  /** Enables automatic Open-Weight Dark Fantasy fallback on commercial refusal (D2). */
  allowDarkFantasyFallback?: boolean;
  /** Optional room & player metadata for hot-room cache tracking and `llm_usage_ledger`. */
  roomId?: string;
  playerId?: string;
  /** Optional present player IDs so deterministic mock narrator can produce targeted `---PRIVATE:<id>---` cues. */
  presentPlayerIds?: string[];
}

export interface LlmUsageReceipt {
  provider: string;
  modelId: string;
  inputTokens: number;
  cachedReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  costMicroUsd: number;
  latencyMs: number;
  wasRefusalFallback: boolean;
}

export interface LlmClient {
  completeText(req: LlmRequest): Promise<{ text: string; usage: LlmUsageReceipt }>;
  completeStructured<T>(req: LlmRequest): Promise<{ data: T; usage: LlmUsageReceipt }>;
  streamText(req: LlmRequest): AsyncIterable<{ delta?: string; usage?: LlmUsageReceipt }>;
  embed(texts: string[]): Promise<number[][]>;
}

export interface ModelPricingSpec {
  provider: LlmProviderName;
  modelId: string;
  /** USD per 1M uncached input tokens. */
  inputUsdPerMTok: number;
  /** USD per 1M cached-read input tokens. */
  cachedReadUsdPerMTok: number;
  /** USD per 1M cache-write input tokens (1.25x for Anthropic explicit cache, 1.0x for implicit). */
  cacheWriteUsdPerMTok: number;
  /** USD per 1M output tokens (including thinking tokens). */
  outputUsdPerMTok: number;
  /** Context token threshold above which pricing jumps (e.g. 100K on Haiku 5.5). */
  priceCliffTokens?: number;
  /** Peak-hour multiplier for APAC peak on DeepSeek (2.0x vs off-peak). */
  apacPeakMultiplier?: number;
}

/**
 * Late-2026 Verified Model Pricing Table (Spec 03 §5.2 & §6.2).
 */
export const MODEL_PRICING_CATALOG: Record<string, ModelPricingSpec> = {
  'claude-haiku-5.5': {
    provider: 'anthropic',
    modelId: 'claude-haiku-5.5',
    inputUsdPerMTok: 0.1,
    cachedReadUsdPerMTok: 0.01,
    cacheWriteUsdPerMTok: 0.125,
    outputUsdPerMTok: 0.5,
    priceCliffTokens: 100_000,
  },
  'claude-sonnet-5.5': {
    provider: 'anthropic',
    modelId: 'claude-sonnet-5.5',
    inputUsdPerMTok: 2.0,
    cachedReadUsdPerMTok: 0.1,
    cacheWriteUsdPerMTok: 2.5,
    outputUsdPerMTok: 10.0,
    priceCliffTokens: 200_000,
  },
  'gemini-2.5-flash-lite': {
    provider: 'google',
    modelId: 'gemini-2.5-flash-lite',
    inputUsdPerMTok: 0.1,
    cachedReadUsdPerMTok: 0.01,
    cacheWriteUsdPerMTok: 0.1,
    outputUsdPerMTok: 0.4,
  },
  'gemini-3.8-flash': {
    provider: 'google',
    modelId: 'gemini-3.8-flash',
    inputUsdPerMTok: 0.75,
    cachedReadUsdPerMTok: 0.075,
    cacheWriteUsdPerMTok: 0.75,
    outputUsdPerMTok: 3.75,
  },
  'gemini-3.1-pro': {
    provider: 'google',
    modelId: 'gemini-3.1-pro',
    inputUsdPerMTok: 2.0,
    cachedReadUsdPerMTok: 0.2,
    cacheWriteUsdPerMTok: 2.0,
    outputUsdPerMTok: 12.0,
    priceCliffTokens: 200_000,
  },
  'gpt-5-nano': {
    provider: 'openai',
    modelId: 'gpt-5-nano',
    inputUsdPerMTok: 0.05,
    cachedReadUsdPerMTok: 0.005,
    cacheWriteUsdPerMTok: 0.05,
    outputUsdPerMTok: 0.4,
  },
  'gpt-5-mini': {
    provider: 'openai',
    modelId: 'gpt-5-mini',
    inputUsdPerMTok: 0.25,
    cachedReadUsdPerMTok: 0.025,
    cacheWriteUsdPerMTok: 0.25,
    outputUsdPerMTok: 2.0,
  },
  'deepseek-v4.1-flash': {
    provider: 'deepseek',
    modelId: 'deepseek-v4.1-flash',
    inputUsdPerMTok: 0.15,
    cachedReadUsdPerMTok: 0.003,
    cacheWriteUsdPerMTok: 0.15,
    outputUsdPerMTok: 0.6,
    apacPeakMultiplier: 2.0,
  },
  'deepseek-v4-pro': {
    provider: 'deepseek',
    modelId: 'deepseek-v4-pro',
    inputUsdPerMTok: 0.66,
    cachedReadUsdPerMTok: 0.022,
    cacheWriteUsdPerMTok: 0.66,
    outputUsdPerMTok: 2.0,
    apacPeakMultiplier: 2.0,
  },
  'groq-gpt-oss-20b': {
    provider: 'groq',
    modelId: 'groq-gpt-oss-20b',
    inputUsdPerMTok: 0.075,
    cachedReadUsdPerMTok: 0.0375,
    cacheWriteUsdPerMTok: 0.075,
    outputUsdPerMTok: 0.3,
  },
};

export const MAX_SAFE_CONTEXT_TOKENS = 16_000;
export const HARD_PRICE_CLIFF_CONTEXT_TOKENS = 100_000;
export const MIN_ON_DEMAND_THINKING_TOKENS = 500;
export const MAX_ON_DEMAND_THINKING_TOKENS = 1500;

/** Lightweight deterministic token estimator (~4 chars/token). */
export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Enforces Spec D15 On-Demand Reasoning Budget:
 * - Routine turns (`reasoning.enabled === false`): strictly `0`.
 * - Novel physics / 1-of-1 (`reasoning.enabled === true`): clamped to `[500, 1500]`.
 */
export function resolveThinkingBudget(policy: ReasoningPolicy): number {
  if (!policy.enabled || policy.maxThinkingTokens <= 0) {
    return 0;
  }
  return Math.min(
    MAX_ON_DEMAND_THINKING_TOKENS,
    Math.max(MIN_ON_DEMAND_THINKING_TOKENS, Math.floor(policy.maxThinkingTokens)),
  );
}

/**
 * Computes exact cost in micro-USD (`1 USD = 1_000_000 micro-USD`) for `llm_usage_ledger`.
 */
export function computeCostMicroUsd(params: {
  modelId: string;
  inputTokens: number;
  cachedReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  isApacPeak?: boolean;
}): number {
  const pricing = MODEL_PRICING_CATALOG[params.modelId] ?? MODEL_PRICING_CATALOG['claude-haiku-5.5']!;
  const peakFactor =
    params.isApacPeak && pricing.apacPeakMultiplier ? pricing.apacPeakMultiplier : 1.0;

  // Since 1M tokens * (USD / MTok) = USD, multiplying by 1_000_000 gives micro-USD = tokens * usdPerMTok!
  const uncachedInputMicro = params.inputTokens * pricing.inputUsdPerMTok * peakFactor;
  const cachedReadMicro = params.cachedReadTokens * pricing.cachedReadUsdPerMTok * peakFactor;
  const cacheWriteMicro = params.cacheWriteTokens * pricing.cacheWriteUsdPerMTok * peakFactor;
  const outputMicro =
    (params.outputTokens + params.thinkingTokens) * pricing.outputUsdPerMTok * peakFactor;

  return Math.max(0, Math.round(uncachedInputMicro + cachedReadMicro + cacheWriteMicro + outputMicro));
}

export function receiptToUsageRecord(
  receipt: LlmUsageReceipt,
  req: Pick<LlmRequest, 'purpose' | 'playerId' | 'roomId'>,
): LlmUsageRecord {
  return {
    playerId: req.playerId ?? null,
    roomId: req.roomId ?? null,
    provider: receipt.provider,
    modelId: receipt.modelId,
    purpose: req.purpose,
    inputTokens: receipt.inputTokens,
    cachedReadTokens: receipt.cachedReadTokens,
    cacheWriteTokens: receipt.cacheWriteTokens,
    outputTokens: receipt.outputTokens,
    thinkingTokens: receipt.thinkingTokens,
    costMicroUsd: receipt.costMicroUsd,
    latencyMs: receipt.latencyMs,
    wasRefusalFallback: receipt.wasRefusalFallback,
    createdAtIso: new Date().toISOString(),
  };
}

/**
 * Detects DeepSeek APAC peak hours (Spec 03 §5.2):
 * Monday–Friday `01:00–04:00 UTC` and `06:00–10:00 UTC` (Asia daytime).
 * US/EU evening hours and weekends are 100% Off-Peak (50% cheaper).
 */
export function isDeepSeekApacPeak(date: Date = new Date()): boolean {
  const utcDay = date.getUTCDay(); // 0 = Sunday, 6 = Saturday
  if (utcDay === 0 || utcDay === 6) {
    return false;
  }
  const utcHour = date.getUTCHours();
  return (utcHour >= 1 && utcHour < 4) || (utcHour >= 6 && utcHour < 10);
}

/**
 * Detects boilerplate commercial LLM safety refusals on fictional M-rated Dark Fantasy prose
 * so `MultiProviderRouterLlmClient` can transparently fall back to Open-Weight models (D2, EVAL-09).
 */
const COMMERCIAL_REFUSAL_PATTERNS: readonly RegExp[] = [
  /\bI (?:cannot|can't|am unable to) (?:fulfill|comply|assist|generate|write|depict)\b/i,
  /\bAs an AI(?: language model)?,?\s*I\b/i,
  /\bI(?:'m| am) sorry,?\s*(?:but )?I (?:cannot|can't)\b/i,
  /\bviolates? (?:my|our) (?:content|safety) (?:policy|guidelines)\b/i,
  /\bI must (?:decline|refuse) (?:this|to)\b/i,
];

export function isBoilerplateRefusal(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return false;
  }
  return COMMERCIAL_REFUSAL_PATTERNS.some((pattern) => pattern.test(trimmed));
}
