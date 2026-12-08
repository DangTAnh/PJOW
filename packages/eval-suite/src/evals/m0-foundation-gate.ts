import {
  ClientFrameSchema,
  ServerFrameSchema,
  parseClientFrame,
  parseServerFrame,
} from '@pjow/protocol';
import {
  CLAIM_MANIFESTED_UNIQUE_CAS_SQL,
  LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL,
} from '@pjow/server/db/cas';
import { SEED_DATA } from '@pjow/server/db/seed-data';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, M0FoundationGateReport } from '../types.js';

const REQUIRED_EXTENSIONS = ['pgcrypto', 'ltree', 'vector'] as const;

const REQUIRED_CANONICAL_ENUMS = [
  'mutability_zone_enum',
  'verdict_lane_enum',
  'unique_state_enum',
  'precedent_status_enum',
] as const;

const REQUIRED_TABLES = [
  // 15 core domain tables
  'world_nodes',
  'world_edges',
  'canonical_facts',
  'world_events',
  'factions',
  'faction_territories',
  'npcs',
  'players',
  'player_hidden_physics',
  'npc_player_relations',
  'world_axioms',
  'precedent_registry',
  'world_uniques',
  'unique_lineage_ledger',
  'verdict_audit_log',
  // 3 operational & Fog-of-War chronicle tables
  'room_public_narration',
  'player_chronicle_entries',
  'llm_usage_ledger',
] as const;

/**
 * Verifies the M0 Foundation Exit Gate:
 * - PostgreSQL 16 DDL completeness (extensions, enums, 15+3 tables, GIST/HNSW/GIN/partial UNIQUE/CAS)
 * - Launch Seed Data (AX-01..AX-07, 1 active L1 country, 3-5 L2 regions, 1-2 L3 hubs, 3-4 factions)
 * - Protocol Zod schemas compile and validate canonical WS frames
 */
export async function runM0FoundationGate(
  ctx: EvalExecutionContext,
): Promise<M0FoundationGateReport> {
  const checks = new AssertionCollector();
  const sql = ctx.ddlSql;

  for (const ext of REQUIRED_EXTENSIONS) {
    checks.check(
      `DDL extension ${ext}`,
      new RegExp(`CREATE\\s+EXTENSION\\s+IF\\s+NOT\\s+EXISTS\\s+${ext}\\b`, 'i').test(sql),
      `Missing extension ${ext}`,
    );
  }

  for (const enumName of REQUIRED_CANONICAL_ENUMS) {
    checks.check(
      `DDL canonical enum ${enumName}`,
      new RegExp(`CREATE\\s+TYPE\\s+${enumName}\\s+AS\\s+ENUM`, 'i').test(sql),
      `Missing enum ${enumName}`,
    );
  }

  for (const table of REQUIRED_TABLES) {
    checks.check(
      `DDL table ${table}`,
      new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${table}\\b`, 'i').test(sql),
      `Missing table ${table}`,
    );
  }

  checks.check(
    'DDL GIST index on world_nodes.path',
    /USING\s+GIST\s*\(\s*path\s*\)/i.test(sql),
    'Missing GIST index on world_nodes(path)',
  );
  checks.check(
    'DDL HNSW pgvector indexes on world_events and precedent_registry',
    /idx_world_events_embedding_hnsw[\s\S]*USING\s+hnsw/i.test(sql) &&
      /idx_precedent_embedding_hnsw[\s\S]*USING\s+hnsw/i.test(sql),
    'Missing HNSW pgvector index',
  );
  checks.check(
    'DDL GIN indexes on ambient_flags_json and verdict_audit_log.actor_ids',
    /USING\s+GIN\s*\(\s*ambient_flags_json\s*\)/i.test(sql) &&
      /USING\s+GIN\s*\(\s*actor_ids\s*\)/i.test(sql),
    'Missing GIN index',
  );
  checks.check(
    'DDL partial UNIQUE index on world_uniques(owner_player_id)',
    /CREATE\s+UNIQUE\s+INDEX[\s\S]*ON\s+world_uniques\s*\(\s*owner_player_id\s*\)\s*WHERE/i.test(
      sql,
    ),
    'Missing partial UNIQUE index on world_uniques',
  );
  checks.check(
    'DDL player_chronicle_entries BIGSERIAL cursor & Fog-of-War columns',
    /player_chronicle_entries[\s\S]*BIGSERIAL\s+PRIMARY\s+KEY/i.test(sql) &&
      /\broom_seq\s+BIGINT\b/i.test(sql) &&
      /\bjoined_room_seq\s+BIGINT\b/i.test(sql) &&
      /\bsub_locale_tag\s+TEXT\b/i.test(sql) &&
      /\bcurrency_copper\s+BIGINT\b/i.test(sql),
    'Missing Fog-of-War / BIGSERIAL / currency_copper columns',
  );
  checks.check(
    'CAS SQL uses FOR UPDATE SKIP LOCKED and optimistic version increment',
    /FOR\s+UPDATE\s+SKIP\s+LOCKED/i.test(LOCK_MANIFESTED_UNIQUE_SKIP_LOCKED_SQL) &&
      /version\s*=\s*version\s*\+\s*1/i.test(CLAIM_MANIFESTED_UNIQUE_CAS_SQL),
    'CAS SQL missing SKIP LOCKED or version increment',
  );

  // Seed data verification
  const axiomCodes = SEED_DATA.axioms.map((a) => a.axiomCode);
  const expectedAxioms = ['AX-01', 'AX-02', 'AX-03', 'AX-04', 'AX-05', 'AX-06', 'AX-07'];
  checks.check(
    'Seed defines all 7 World Axioms (AX-01..AX-07)',
    expectedAxioms.every((code) => axiomCodes.includes(code)),
    `Found axioms: ${axiomCodes.join(', ')}`,
  );

  const activeCountries = SEED_DATA.worldNodes.filter(
    (n) => n.lodLevel === 'L1' && n.lodState === 'MATERIALIZED',
  );
  const regions = SEED_DATA.worldNodes.filter((n) => n.lodLevel === 'L2');
  const coreHubs = SEED_DATA.worldNodes.filter(
    (n) => n.lodLevel === 'L3' && n.mutabilityZone === 'CORE_HUB',
  );

  checks.check(
    'Seed defines 1 active Launch Country (L1)',
    activeCountries.length === 1,
    `Expected 1 materialized L1 country, found ${activeCountries.length}`,
  );
  checks.check(
    'Seed defines 3-5 Regions (L2)',
    regions.length >= 3 && regions.length <= 5,
    `Expected 3-5 L2 regions, found ${regions.length}`,
  );
  checks.check(
    'Seed defines 1-2 Core Hubs (L3)',
    coreHubs.length >= 1 && coreHubs.length <= 2,
    `Expected 1-2 L3 core hubs, found ${coreHubs.length}`,
  );
  checks.check(
    'Seed defines 3-4 Launch Factions',
    SEED_DATA.factions.length >= 3 && SEED_DATA.factions.length <= 4,
    `Expected 3-4 factions, found ${SEED_DATA.factions.length}`,
  );

  // Protocol Zod round-trip checks
  const validClient = parseClientFrame({
    type: 'action.submit',
    clientMessageId: 'msg-m0-001',
    text: 'I step out into the rain along the basalt pier.',
  });
  const validServer = parseServerFrame({
    type: 'room.entry_snapshot',
    cursorId: 1,
    roomSeq: 43,
    locationTitle: 'Ashveil Ledger Guildhall',
    prose: 'Iron candelabras cast steady amber light across heavy oak tables.',
  });
  checks.check(
    'Protocol ClientFrameSchema & ServerFrameSchema validate canonical frames',
    validClient.success &&
      validServer.success &&
      ClientFrameSchema.safeParse({ type: 'unknown' }).success === false &&
      ServerFrameSchema.safeParse({ type: 'unknown' }).success === false,
    'Protocol frame validation failed',
  );

  return {
    passed: checks.allPassed,
    durationMs: checks.durationMs(),
    checksPassed: checks.passedCount,
    checksTotal: checks.totalCount,
    failures: checks.failures,
  };
}
