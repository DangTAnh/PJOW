import type { Pool } from 'pg';
import type { LlmUsageRecord } from '@pjow/protocol';

export const TARGET_SOLO_COGS_USD_PER_PLAYER_HR = 0.16 as const;
export const TARGET_GROUPED_COGS_USD_PER_PLAYER_HR = 0.09 as const;
export const TARGET_GLOBAL_CACHE_HIT_RATE = 0.95 as const;
export const TARGET_STAGE0_ABSORPTION_RATE = 0.4 as const;

export interface UsageLedgerRepository {
  record(entry: LlmUsageRecord): Promise<{ id: number }>;
  listSince(sinceIso: string): Promise<LlmUsageRecord[]>;
  getAll(): Promise<LlmUsageRecord[]>;
}

/**
 * In-memory `llm_usage_ledger` telemetry store for tests & local dev.
 */
export class InMemoryUsageLedger implements UsageLedgerRepository {
  private nextId = 1;
  private readonly records: LlmUsageRecord[] = [];

  async record(entry: LlmUsageRecord): Promise<{ id: number }> {
    const id = this.nextId++;
    this.records.push({
      ...entry,
      id,
      createdAtIso: entry.createdAtIso ?? new Date().toISOString(),
    });
    return { id };
  }

  async listSince(sinceIso: string): Promise<LlmUsageRecord[]> {
    const sinceMs = Date.parse(sinceIso);
    return this.records.filter((r) => Date.parse(r.createdAtIso ?? '') >= sinceMs);
  }

  async getAll(): Promise<LlmUsageRecord[]> {
    return [...this.records];
  }
}

/**
 * PostgreSQL `llm_usage_ledger` telemetry store matching `001_init_schema.sql`.
 */
export class PostgresUsageLedger implements UsageLedgerRepository {
  constructor(private readonly pool: Pool) {}

  async record(entry: LlmUsageRecord): Promise<{ id: number }> {
    const result = await this.pool.query<{ id: string | number }>(
      `
      INSERT INTO llm_usage_ledger (
        player_id,
        room_id,
        provider,
        model_id,
        purpose,
        input_tokens,
        cached_read_tokens,
        cache_write_tokens,
        output_tokens,
        thinking_tokens,
        cost_micro_usd,
        latency_ms
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id
      `,
      [
        entry.playerId ?? null,
        entry.roomId ?? null,
        entry.provider,
        entry.modelId,
        entry.purpose,
        entry.inputTokens,
        entry.cachedReadTokens,
        entry.cacheWriteTokens,
        entry.outputTokens,
        entry.thinkingTokens,
        entry.costMicroUsd,
        entry.latencyMs,
      ],
    );
    return { id: Number(result.rows[0]?.id ?? 0) };
  }

  async listSince(sinceIso: string): Promise<LlmUsageRecord[]> {
    const result = await this.pool.query<{
      id: string | number;
      player_id: string | null;
      room_id: string | null;
      provider: string;
      model_id: string;
      purpose: string;
      input_tokens: number;
      cached_read_tokens: number;
      cache_write_tokens: number;
      output_tokens: number;
      thinking_tokens: number;
      cost_micro_usd: number;
      latency_ms: number;
      created_at: Date | string;
    }>(
      `
      SELECT id, player_id, room_id, provider, model_id, purpose,
             input_tokens, cached_read_tokens, cache_write_tokens,
             output_tokens, thinking_tokens, cost_micro_usd, latency_ms, created_at
      FROM llm_usage_ledger
      WHERE created_at >= $1::timestamptz
      ORDER BY id ASC
      `,
      [sinceIso],
    );

    return result.rows.map((row) => ({
      id: Number(row.id),
      playerId: row.player_id,
      roomId: row.room_id,
      provider: row.provider,
      modelId: row.model_id,
      purpose: row.purpose,
      inputTokens: row.input_tokens,
      cachedReadTokens: row.cached_read_tokens,
      cacheWriteTokens: row.cache_write_tokens,
      outputTokens: row.output_tokens,
      thinkingTokens: row.thinking_tokens,
      costMicroUsd: row.cost_micro_usd,
      latencyMs: row.latency_ms,
      createdAtIso:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }));
  }

  async getAll(): Promise<LlmUsageRecord[]> {
    return this.listSince('1970-01-01T00:00:00.000Z');
  }
}

export interface CogsSummary {
  totalCalls: number;
  totalCostUsd: number;
  totalCostMicroUsd: number;
  playerHours: number;
  costPerPlayerHourUsd: number;
  cacheHitRate: number;
  p95LatencyMs: number;
  meetsSoloTarget: boolean;
  meetsGroupedTarget: boolean;
  meetsCacheHitTarget: boolean;
}

/**
 * Unit Economics & COGS Calculator (Spec 03 §6.2, EVAL-10).
 * Validates `<= $0.16/player-hr` (solo) and `<= $0.09/player-hr` (grouped 3–4 players).
 */
export function calculateCogsSummary(params: {
  records: readonly LlmUsageRecord[];
  activePlayerHours: number;
}): CogsSummary {
  const { records, activePlayerHours } = params;
  const safePlayerHours = Math.max(0.0001, activePlayerHours);

  let totalCostMicroUsd = 0;
  let totalCachedRead = 0;
  let totalCacheEligible = 0;
  const latencies: number[] = [];

  for (const rec of records) {
    totalCostMicroUsd += rec.costMicroUsd;
    totalCachedRead += rec.cachedReadTokens;
    totalCacheEligible += rec.cachedReadTokens + rec.cacheWriteTokens;
    latencies.push(rec.latencyMs);
  }

  const totalCostUsd = totalCostMicroUsd / 1_000_000;
  const costPerPlayerHourUsd = totalCostUsd / safePlayerHours;
  const cacheHitRate = totalCacheEligible > 0 ? totalCachedRead / totalCacheEligible : 1;

  latencies.sort((a, b) => a - b);
  const p95Idx = latencies.length === 0 ? 0 : Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95));
  const p95LatencyMs = latencies[p95Idx] ?? 0;

  return {
    totalCalls: records.length,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    totalCostMicroUsd,
    playerHours: activePlayerHours,
    costPerPlayerHourUsd: Number(costPerPlayerHourUsd.toFixed(6)),
    cacheHitRate: Number(cacheHitRate.toFixed(4)),
    p95LatencyMs,
    meetsSoloTarget: costPerPlayerHourUsd <= TARGET_SOLO_COGS_USD_PER_PLAYER_HR,
    meetsGroupedTarget: costPerPlayerHourUsd <= TARGET_GROUPED_COGS_USD_PER_PLAYER_HR,
    meetsCacheHitTarget: cacheHitRate >= TARGET_GLOBAL_CACHE_HIT_RATE,
  };
}
