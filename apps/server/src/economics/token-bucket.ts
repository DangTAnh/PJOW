import type Redis from 'ioredis';

export type PlayerPlanTier = 'ALPHA_INVITE' | 'TRIAL' | 'SUB_STANDARD' | 'BYOK';

export interface TokenBucketConsumeResult {
  allowed: boolean;
  retryAfterMs: number;
  remainingHourlyTokens: number;
  remainingDailyTurns: number;
  reason?: string;
}

export interface TokenBucketLimiter {
  consumeLlmAction(params: {
    playerId: string;
    tierPlan?: PlayerPlanTier;
    estimatedTokens?: number;
  }): Promise<TokenBucketConsumeResult>;
}

export interface TokenBucketConfig {
  /** Minimum interval between LLM-invoking actions per player (Spec 03 §6.1: 1 action / 3s). */
  minActionIntervalMs?: number;
  /** Maximum LLM tokens allowed per player per rolling hour (default 180,000). */
  hourlyTokenCap?: number;
  /** Maximum daily LLM turns for TRIAL tier (Spec 03 §6.1: <= 25 turns/day). */
  trialDailyTurnCap?: number;
  /** Maximum daily LLM turns for paid / Alpha accounts (default 600). */
  standardDailyTurnCap?: number;
  now?: () => number;
}

interface PlayerBucketState {
  lastActionMs: number;
  hourWindowStartMs: number;
  hourTokensUsed: number;
  dayWindowStartMs: number;
  dayTurnsUsed: number;
}

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * In-memory 3-tier Token Bucket Limiter (per-3s action pace + hourly token cap + daily turn cap).
 * Used directly in local dev/CI and as automatic fallback when Redis is unavailable.
 */
export class InMemoryTokenBucketLimiter implements TokenBucketLimiter {
  private readonly minActionIntervalMs: number;
  private readonly hourlyTokenCap: number;
  private readonly trialDailyTurnCap: number;
  private readonly standardDailyTurnCap: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, PlayerBucketState>();

  constructor(config: TokenBucketConfig = {}) {
    this.minActionIntervalMs = config.minActionIntervalMs ?? 3_000;
    this.hourlyTokenCap = config.hourlyTokenCap ?? 180_000;
    this.trialDailyTurnCap = config.trialDailyTurnCap ?? 25;
    this.standardDailyTurnCap = config.standardDailyTurnCap ?? 600;
    this.now = config.now ?? (() => Date.now());
  }

  async consumeLlmAction(params: {
    playerId: string;
    tierPlan?: PlayerPlanTier;
    estimatedTokens?: number;
  }): Promise<TokenBucketConsumeResult> {
    const nowMs = this.now();
    const tokens = Math.max(1, params.estimatedTokens ?? 3_000);
    const dailyCap =
      params.tierPlan === 'TRIAL' ? this.trialDailyTurnCap : this.standardDailyTurnCap;

    let state = this.buckets.get(params.playerId);
    if (!state) {
      state = {
        lastActionMs: -Infinity,
        hourWindowStartMs: nowMs,
        hourTokensUsed: 0,
        dayWindowStartMs: nowMs,
        dayTurnsUsed: 0,
      };
      this.buckets.set(params.playerId, state);
    }

    if (nowMs - state.hourWindowStartMs >= ONE_HOUR_MS) {
      state.hourWindowStartMs = nowMs;
      state.hourTokensUsed = 0;
    }
    if (nowMs - state.dayWindowStartMs >= ONE_DAY_MS) {
      state.dayWindowStartMs = nowMs;
      state.dayTurnsUsed = 0;
    }

    const elapsedSinceLast = nowMs - state.lastActionMs;
    if (elapsedSinceLast < this.minActionIntervalMs) {
      return {
        allowed: false,
        retryAfterMs: Math.ceil(this.minActionIntervalMs - elapsedSinceLast),
        remainingHourlyTokens: Math.max(0, this.hourlyTokenCap - state.hourTokensUsed),
        remainingDailyTurns: Math.max(0, dailyCap - state.dayTurnsUsed),
        reason: 'Action pace exceeded (max 1 LLM action per 3 seconds)',
      };
    }

    if (state.dayTurnsUsed + 1 > dailyCap) {
      return {
        allowed: false,
        retryAfterMs: Math.max(1_000, state.dayWindowStartMs + ONE_DAY_MS - nowMs),
        remainingHourlyTokens: Math.max(0, this.hourlyTokenCap - state.hourTokensUsed),
        remainingDailyTurns: 0,
        reason: 'Daily turn quota reached for current plan tier',
      };
    }

    if (state.hourTokensUsed + tokens > this.hourlyTokenCap) {
      return {
        allowed: false,
        retryAfterMs: Math.max(1_000, state.hourWindowStartMs + ONE_HOUR_MS - nowMs),
        remainingHourlyTokens: Math.max(0, this.hourlyTokenCap - state.hourTokensUsed),
        remainingDailyTurns: Math.max(0, dailyCap - state.dayTurnsUsed),
        reason: 'Hourly token cap reached',
      };
    }

    state.lastActionMs = nowMs;
    state.hourTokensUsed += tokens;
    state.dayTurnsUsed += 1;

    return {
      allowed: true,
      retryAfterMs: 0,
      remainingHourlyTokens: Math.max(0, this.hourlyTokenCap - state.hourTokensUsed),
      remainingDailyTurns: Math.max(0, dailyCap - state.dayTurnsUsed),
    };
  }
}

const REDIS_TOKEN_BUCKET_LUA = `
local pace_key = KEYS[1]
local hour_key = KEYS[2]
local day_key  = KEYS[3]

local interval_ms = tonumber(ARGV[1])
local req_tokens  = tonumber(ARGV[2])
local hour_cap    = tonumber(ARGV[3])
local day_cap     = tonumber(ARGV[4])

local pace_ttl = redis.call('PTTL', pace_key)
if pace_ttl > 0 then
  local hour_used = tonumber(redis.call('GET', hour_key) or '0')
  local day_used = tonumber(redis.call('GET', day_key) or '0')
  return {0, pace_ttl, math.max(0, hour_cap - hour_used), math.max(0, day_cap - day_used), 'PACE'}
end

local day_used = tonumber(redis.call('GET', day_key) or '0')
if day_used + 1 > day_cap then
  local day_ttl = math.max(1000, redis.call('PTTL', day_key))
  local hour_used = tonumber(redis.call('GET', hour_key) or '0')
  return {0, day_ttl, math.max(0, hour_cap - hour_used), 0, 'DAILY_CAP'}
end

local hour_used = tonumber(redis.call('GET', hour_key) or '0')
if hour_used + req_tokens > hour_cap then
  local hour_ttl = math.max(1000, redis.call('PTTL', hour_key))
  return {0, hour_ttl, math.max(0, hour_cap - hour_used), math.max(0, day_cap - day_used), 'HOURLY_CAP'}
end

redis.call('PSETEX', pace_key, interval_ms, '1')
local new_hour = redis.call('INCRBY', hour_key, req_tokens)
if new_hour == req_tokens then
  redis.call('EXPIRE', hour_key, 3600)
end
local new_day = redis.call('INCR', day_key)
if new_day == 1 then
  redis.call('EXPIRE', day_key, 86400)
end

return {1, 0, math.max(0, hour_cap - new_hour), math.max(0, day_cap - new_day), 'OK'}
`;

/**
 * Production Redis 7 Token Bucket Limiter using atomic Lua execution (`ioredis`),
 * with automatic fallback to `InMemoryTokenBucketLimiter` if Redis is absent or unreachable.
 */
export class RedisTokenBucketLimiter implements TokenBucketLimiter {
  private readonly redis: Redis | null;
  private readonly fallback: InMemoryTokenBucketLimiter;
  private readonly minActionIntervalMs: number;
  private readonly hourlyTokenCap: number;
  private readonly trialDailyTurnCap: number;
  private readonly standardDailyTurnCap: number;

  constructor(redis: Redis | null, config: TokenBucketConfig = {}) {
    this.redis = redis;
    this.fallback = new InMemoryTokenBucketLimiter(config);
    this.minActionIntervalMs = config.minActionIntervalMs ?? 3_000;
    this.hourlyTokenCap = config.hourlyTokenCap ?? 180_000;
    this.trialDailyTurnCap = config.trialDailyTurnCap ?? 25;
    this.standardDailyTurnCap = config.standardDailyTurnCap ?? 600;
  }

  async consumeLlmAction(params: {
    playerId: string;
    tierPlan?: PlayerPlanTier;
    estimatedTokens?: number;
  }): Promise<TokenBucketConsumeResult> {
    if (!this.redis) {
      return this.fallback.consumeLlmAction(params);
    }

    const tokens = Math.max(1, params.estimatedTokens ?? 3_000);
    const dailyCap =
      params.tierPlan === 'TRIAL' ? this.trialDailyTurnCap : this.standardDailyTurnCap;

    try {
      const result = (await this.redis.eval(
        REDIS_TOKEN_BUCKET_LUA,
        3,
        `pjow:tb:pace:${params.playerId}`,
        `pjow:tb:hour:${params.playerId}`,
        `pjow:tb:day:${params.playerId}`,
        String(this.minActionIntervalMs),
        String(tokens),
        String(this.hourlyTokenCap),
        String(dailyCap),
      )) as [number, number, number, number, string];

      const [allowedFlag, retryAfterMs, remainingHourlyTokens, remainingDailyTurns, code] = result;
      return {
        allowed: allowedFlag === 1,
        retryAfterMs: Number(retryAfterMs) || 0,
        remainingHourlyTokens: Number(remainingHourlyTokens) || 0,
        remainingDailyTurns: Number(remainingDailyTurns) || 0,
        reason: allowedFlag === 1 ? undefined : `Rate limited by Redis token bucket (${code})`,
      };
    } catch {
      return this.fallback.consumeLlmAction(params);
    }
  }
}
