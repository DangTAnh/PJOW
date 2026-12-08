import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { ChronicleEntry, ChronicleEntryKind } from '@pjow/protocol';

export interface SavePublicNarrationInput {
  roomId: string;
  roomSeq: number;
  tickBatchId: string;
  publicProseText: string;
  createdAtIso?: string;
}

export interface AppendPlayerChronicleInput {
  playerId: string;
  roomId: string;
  roomSeq: number;
  entryKind: ChronicleEntryKind;
  publicNarrationId?: string | null;
  privateProseText?: string | null;
  playerInputEcho?: string | null;
  createdAtIso?: string;
}

export interface ChronicleRepository {
  savePublicNarration(input: SavePublicNarrationInput): Promise<{ id: string }>;
  appendPlayerEntry(input: AppendPlayerChronicleInput): Promise<ChronicleEntry>;
  getEntriesForPlayer(
    playerId: string,
    afterCursorId: number,
    limit?: number,
  ): Promise<ChronicleEntry[]>;
  getLatestCursorId(playerId: string): Promise<number>;
  getPlayerJoinedSeq(playerId: string, roomId: string): Promise<number | null>;
  setPlayerJoinedSeq(
    playerId: string,
    roomId: string,
    joinedSeq: number,
    subLocaleTag?: string,
  ): Promise<void>;
}

interface StoredPublicNarration {
  id: string;
  roomId: string;
  roomSeq: number;
  tickBatchId: string;
  publicProseText: string;
  createdAtIso: string;
}

interface StoredPlayerChronicleRow {
  id: number;
  playerId: string;
  roomId: string;
  roomSeq: number;
  entryKind: ChronicleEntryKind;
  publicNarrationId: string | null;
  privateProseText: string | null;
  playerInputEcho: string | null;
  createdAtIso: string;
}

/**
 * In-memory implementation of `ChronicleRepository` mirroring PostgreSQL
 * `room_public_narration` and `player_chronicle_entries` (BIGSERIAL cursor)
 * for fast unit/integration tests and Docker-free local development.
 */
export class InMemoryChronicleRepository implements ChronicleRepository {
  private nextCursorId = 1;
  private readonly publicById = new Map<string, StoredPublicNarration>();
  private readonly publicByRoomSeq = new Map<string, StoredPublicNarration>();
  private readonly rowsByPlayer = new Map<string, StoredPlayerChronicleRow[]>();
  private readonly joinedSeqByPlayerRoom = new Map<string, number>();

  private roomSeqKey(roomId: string, roomSeq: number): string {
    return `${roomId}::${roomSeq}`;
  }

  private playerRoomKey(playerId: string, roomId: string): string {
    return `${playerId}::${roomId}`;
  }

  async savePublicNarration(input: SavePublicNarrationInput): Promise<{ id: string }> {
    const key = this.roomSeqKey(input.roomId, input.roomSeq);
    const existing = this.publicByRoomSeq.get(key);
    if (existing) {
      return { id: existing.id };
    }
    const record: StoredPublicNarration = {
      id: randomUUID(),
      roomId: input.roomId,
      roomSeq: input.roomSeq,
      tickBatchId: input.tickBatchId,
      publicProseText: input.publicProseText,
      createdAtIso: input.createdAtIso ?? new Date().toISOString(),
    };
    this.publicById.set(record.id, record);
    this.publicByRoomSeq.set(key, record);
    return { id: record.id };
  }

  async appendPlayerEntry(input: AppendPlayerChronicleInput): Promise<ChronicleEntry> {
    const publicNarrationId = input.publicNarrationId ?? null;
    const privateProseText = input.privateProseText ?? null;
    if (publicNarrationId === null && privateProseText === null) {
      throw new Error('Chronicle entry must have publicNarrationId or privateProseText');
    }

    const cursorId = this.nextCursorId++;
    const createdAtIso = input.createdAtIso ?? new Date().toISOString();
    const row: StoredPlayerChronicleRow = {
      id: cursorId,
      playerId: input.playerId,
      roomId: input.roomId,
      roomSeq: input.roomSeq,
      entryKind: input.entryKind,
      publicNarrationId,
      privateProseText,
      playerInputEcho: input.playerInputEcho ?? null,
      createdAtIso,
    };

    const list = this.rowsByPlayer.get(input.playerId) ?? [];
    list.push(row);
    this.rowsByPlayer.set(input.playerId, list);

    return this.materializeEntry(row);
  }

  async getEntriesForPlayer(
    playerId: string,
    afterCursorId: number,
    limit = 50,
  ): Promise<ChronicleEntry[]> {
    const rows = this.rowsByPlayer.get(playerId) ?? [];
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const filtered: ChronicleEntry[] = [];

    for (const row of rows) {
      if (row.id <= afterCursorId) {
        continue;
      }
      // Defense-in-depth Temporal Fog of War check against stored joined_room_seq.
      const joinedSeq = this.joinedSeqByPlayerRoom.get(this.playerRoomKey(playerId, row.roomId));
      if (joinedSeq !== undefined && row.roomSeq < joinedSeq) {
        continue;
      }
      filtered.push(this.materializeEntry(row));
      if (filtered.length >= safeLimit) {
        break;
      }
    }

    return filtered;
  }

  async getLatestCursorId(playerId: string): Promise<number> {
    const rows = this.rowsByPlayer.get(playerId);
    if (!rows || rows.length === 0) {
      return 0;
    }
    const last = rows[rows.length - 1];
    return last ? last.id : 0;
  }

  async getPlayerJoinedSeq(playerId: string, roomId: string): Promise<number | null> {
    const value = this.joinedSeqByPlayerRoom.get(this.playerRoomKey(playerId, roomId));
    return value ?? null;
  }

  async setPlayerJoinedSeq(
    playerId: string,
    roomId: string,
    joinedSeq: number,
    _subLocaleTag?: string,
  ): Promise<void> {
    this.joinedSeqByPlayerRoom.set(this.playerRoomKey(playerId, roomId), joinedSeq);
  }

  /** Helper for tests/evals to verify 1-row normalization of `room_public_narration`. */
  getPublicNarrationCount(roomId?: string): number {
    if (!roomId) {
      return this.publicById.size;
    }
    let count = 0;
    for (const record of this.publicById.values()) {
      if (record.roomId === roomId) {
        count += 1;
      }
    }
    return count;
  }

  private materializeEntry(row: StoredPlayerChronicleRow): ChronicleEntry {
    const publicRecord = row.publicNarrationId
      ? this.publicById.get(row.publicNarrationId)
      : undefined;
    const prose =
      row.entryKind === 'PUBLIC_SCENE'
        ? (publicRecord?.publicProseText ?? row.privateProseText ?? '')
        : (row.privateProseText ?? publicRecord?.publicProseText ?? '');

    return {
      cursorId: row.id,
      playerId: row.playerId,
      roomId: row.roomId,
      roomSeq: row.roomSeq,
      kind: row.entryKind,
      playerInputEcho: row.playerInputEcho,
      prose,
      privateProse: row.entryKind === 'PUBLIC_SCENE' ? row.privateProseText : null,
      createdAtIso: row.createdAtIso,
    };
  }
}

interface PgChronicleQueryRow {
  cursor_id: string | number;
  player_id: string;
  room_id: string;
  room_seq: string | number;
  entry_kind: ChronicleEntryKind;
  public_prose_text: string | null;
  private_prose_text: string | null;
  player_input_echo: string | null;
  created_at: Date | string;
}

/**
 * Production PostgreSQL `ChronicleRepository` backed by `room_public_narration`,
 * `player_chronicle_entries` (BIGSERIAL cursor), and `players.joined_room_seq`.
 */
export class PostgresChronicleRepository implements ChronicleRepository {
  constructor(private readonly pool: Pool) {}

  async savePublicNarration(input: SavePublicNarrationInput): Promise<{ id: string }> {
    const result = await this.pool.query<{ id: string }>(
      `
      INSERT INTO room_public_narration (room_id, room_seq, tick_batch_id, public_prose_text)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (room_id, room_seq)
      DO UPDATE SET public_prose_text = EXCLUDED.public_prose_text
      RETURNING id
      `,
      [input.roomId, input.roomSeq, input.tickBatchId, input.publicProseText],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to persist room_public_narration row');
    }
    return { id: row.id };
  }

  async appendPlayerEntry(input: AppendPlayerChronicleInput): Promise<ChronicleEntry> {
    const result = await this.pool.query<PgChronicleQueryRow>(
      `
      WITH inserted AS (
        INSERT INTO player_chronicle_entries (
          player_id,
          room_id,
          room_seq,
          entry_kind,
          public_narration_id,
          private_prose_text,
          player_input_echo
        )
        VALUES ($1, $2, $3, $4::chronicle_entry_kind_enum, $5, $6, $7)
        RETURNING
          id,
          player_id,
          room_id,
          room_seq,
          entry_kind,
          public_narration_id,
          private_prose_text,
          player_input_echo,
          created_at
      )
      SELECT
        i.id AS cursor_id,
        i.player_id,
        i.room_id,
        i.room_seq,
        i.entry_kind,
        r.public_prose_text,
        i.private_prose_text,
        i.player_input_echo,
        i.created_at
      FROM inserted i
      LEFT JOIN room_public_narration r ON r.id = i.public_narration_id
      `,
      [
        input.playerId,
        input.roomId,
        input.roomSeq,
        input.entryKind,
        input.publicNarrationId ?? null,
        input.privateProseText ?? null,
        input.playerInputEcho ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to append player_chronicle_entries row');
    }
    return this.mapPgRow(row);
  }

  async getEntriesForPlayer(
    playerId: string,
    afterCursorId: number,
    limit = 50,
  ): Promise<ChronicleEntry[]> {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const result = await this.pool.query<PgChronicleQueryRow>(
      `
      SELECT
        pce.id AS cursor_id,
        pce.player_id,
        pce.room_id,
        pce.room_seq,
        pce.entry_kind,
        rpn.public_prose_text,
        pce.private_prose_text,
        pce.player_input_echo,
        pce.created_at
      FROM player_chronicle_entries pce
      LEFT JOIN room_public_narration rpn ON rpn.id = pce.public_narration_id
      LEFT JOIN players p ON p.id = pce.player_id
      WHERE pce.player_id = $1
        AND pce.id > $2
        AND (p.current_node_id IS DISTINCT FROM pce.room_id OR pce.room_seq >= p.joined_room_seq)
      ORDER BY pce.id ASC
      LIMIT $3
      `,
      [playerId, afterCursorId, safeLimit],
    );

    return result.rows.map((row) => this.mapPgRow(row));
  }

  async getLatestCursorId(playerId: string): Promise<number> {
    const result = await this.pool.query<{ max_id: string | number | null }>(
      `SELECT COALESCE(MAX(id), 0) AS max_id FROM player_chronicle_entries WHERE player_id = $1`,
      [playerId],
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? 0 : Number(value);
  }

  async getPlayerJoinedSeq(playerId: string, roomId: string): Promise<number | null> {
    const result = await this.pool.query<{ joined_room_seq: string | number }>(
      `
      SELECT joined_room_seq
      FROM players
      WHERE id = $1 AND current_node_id = $2
      `,
      [playerId, roomId],
    );
    const row = result.rows[0];
    return row ? Number(row.joined_room_seq) : null;
  }

  async setPlayerJoinedSeq(
    playerId: string,
    roomId: string,
    joinedSeq: number,
    subLocaleTag?: string,
  ): Promise<void> {
    await this.pool.query(
      `
      UPDATE players
      SET current_node_id = $2,
          joined_room_seq = $3,
          sub_locale_tag = COALESCE($4, sub_locale_tag),
          updated_at = now()
      WHERE id = $1
      `,
      [playerId, roomId, joinedSeq, subLocaleTag ?? null],
    );
  }

  private mapPgRow(row: PgChronicleQueryRow): ChronicleEntry {
    const prose =
      row.entry_kind === 'PUBLIC_SCENE'
        ? (row.public_prose_text ?? row.private_prose_text ?? '')
        : (row.private_prose_text ?? row.public_prose_text ?? '');
    const createdAtIso =
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at);

    return {
      cursorId: Number(row.cursor_id),
      playerId: row.player_id,
      roomId: row.room_id,
      roomSeq: Number(row.room_seq),
      kind: row.entry_kind,
      playerInputEcho: row.player_input_echo,
      prose,
      privateProse: row.entry_kind === 'PUBLIC_SCENE' ? row.private_prose_text : null,
      createdAtIso,
    };
  }
}
