import type { Pool, PoolClient } from 'pg';

/**
 * Canonical ACID Compare-And-Swap (CAS) & SKIP LOCKED SQL queries for
 * 1-of-1 `world_uniques` contention (Spec 03 §2.6, EVAL-07).
 */

export const LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL = `
SELECT unique_id, name, version
FROM world_uniques
WHERE unique_id = $1
  AND state = 'MANIFESTED_WORLD'
  AND version = $2
FOR UPDATE SKIP LOCKED;
`.trim();

export const CLAIM_MANIFESTED_UNIQUE_CAS_SQL = `
UPDATE world_uniques
SET state              = 'ATTUNED',
    owner_player_id    = $1,
    manifested_node_id = NULL,
    attuned_at         = now(),
    last_active_at     = now(),
    version            = version + 1,
    updated_at         = now()
WHERE unique_id = $2
  AND state     = 'MANIFESTED_WORLD'
  AND version   = $3
RETURNING unique_id, name, version;
`.trim();

export const INSERT_UNIQUE_LINEAGE_SQL = `
INSERT INTO unique_lineage_ledger (unique_id, event_type, to_player_id, node_id, chronicle_note)
VALUES ($1, 'CLAIMED', $2, $3, $4)
RETURNING id;
`.trim();

export interface ClaimUniqueCasParams {
  uniqueId: string;
  expectedVersion: number;
  winnerPlayerId: string;
  roomId: string;
  diegeticNote: string;
}

export interface ClaimUniqueCasResult {
  claimed: boolean;
  uniqueId?: string;
  name?: string;
  newVersion?: number;
  lineageId?: number;
  reason?: 'CAS_CONFLICT' | 'LOCKED_BY_PEER' | 'PLAYER_ALREADY_ATTUNED';
}

/**
 * Executes an atomic PostgreSQL transaction using `FOR UPDATE SKIP LOCKED` +
 * optimistic `version` CAS to guarantee at most 1 winner among concurrent
 * claim attempts on a `MANIFESTED_WORLD` 1-of-1 unique.
 */
export async function claimManifestedUniqueCas(
  pool: Pool,
  params: ClaimUniqueCasParams,
): Promise<ClaimUniqueCasResult> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<{
      unique_id: string;
      name: string;
      version: string;
    }>(LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL, [params.uniqueId, params.expectedVersion]);

    if (lockRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return { claimed: false, reason: 'LOCKED_BY_PEER' };
    }

    const updateRes = await client.query<{
      unique_id: string;
      name: string;
      version: string;
    }>(CLAIM_MANIFESTED_UNIQUE_CAS_SQL, [
      params.winnerPlayerId,
      params.uniqueId,
      params.expectedVersion,
    ]);

    if (updateRes.rowCount === 0 || !updateRes.rows[0]) {
      await client.query('ROLLBACK');
      return { claimed: false, reason: 'CAS_CONFLICT' };
    }

    const lineageRes = await client.query<{ id: string }>(INSERT_UNIQUE_LINEAGE_SQL, [
      params.uniqueId,
      params.winnerPlayerId,
      params.roomId,
      params.diegeticNote,
    ]);

    await client.query('COMMIT');
    const row = updateRes.rows[0];
    return {
      claimed: true,
      uniqueId: row.unique_id,
      name: row.name,
      newVersion: Number(row.version),
      lineageId: lineageRes.rows[0] ? Number(lineageRes.rows[0].id) : undefined,
    };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    const pgCode = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (pgCode === '23505') {
      return { claimed: false, reason: 'PLAYER_ALREADY_ATTUNED' };
    }
    throw err;
  } finally {
    client.release();
  }
}
