-- ============================================================================
-- PROJECT OPENWORLD — CANONICAL POSTGRESQL 16+ SCHEMA (REV 2: WEB UI PIVOT)
-- 15 Core Domain Tables + 3 Operational / Fog-of-War Chronicle Tables
-- Idempotent migration safe for repeated execution (`npm run db:migrate`)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS ltree;
CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================================
-- 1. CUSTOM ENUMS (Including 4 Canonical Enums + Supporting Schema Enums)
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'lod_level_enum') THEN
        CREATE TYPE lod_level_enum AS ENUM ('L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'lod_state_enum') THEN
        CREATE TYPE lod_state_enum AS ENUM ('UNSEEDED', 'STUBBED', 'MATERIALIZED', 'HIBERNATED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'mutability_zone_enum') THEN
        CREATE TYPE mutability_zone_enum AS ENUM ('CORE_HUB', 'CIVILIZED_FRONTIER', 'LAWLESS_WILDERNESS');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'npc_lod_enum') THEN
        CREATE TYPE npc_lod_enum AS ENUM ('CROWD', 'STUB', 'ACTOR');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'precedent_status_enum') THEN
        CREATE TYPE precedent_status_enum AS ENUM (
            'PROPOSED',
            'VERIFIED_CONSERVATION',
            'FROZEN_CANON',
            'REJECTED_ARCHIVE',
            'REVOKED'
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'unique_state_enum') THEN
        CREATE TYPE unique_state_enum AS ENUM (
            'FORGING_SANDBOX',
            'UNMANIFESTED_POOL',
            'MANIFESTED_WORLD',
            'ATTUNED',
            'DORMANT_GRACE',
            'RECLAIMED_SEEDING'
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'verdict_lane_enum') THEN
        CREATE TYPE verdict_lane_enum AS ENUM (
            'LANE_A_DETERMINISTIC',
            'LANE_B_SOCIAL',
            'LANE_C_NEURO_SYMBOLIC'
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bitd_position_enum') THEN
        CREATE TYPE bitd_position_enum AS ENUM (
            'CONTROLLED',
            'RISKY',
            'DESPERATE',
            'IMPOSSIBLE',
            'TRIVIAL'
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bitd_effect_enum') THEN
        CREATE TYPE bitd_effect_enum AS ENUM (
            'ZERO',
            'LIMITED',
            'STANDARD',
            'GREAT',
            'EXTREME'
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'chronicle_entry_kind_enum') THEN
        CREATE TYPE chronicle_entry_kind_enum AS ENUM (
            'ROOM_ENTRY_SNAPSHOT',
            'PUBLIC_SCENE',
            'PRIVATE_CUE',
            'WHISPER_EXCHANGE',
            'SYSTEM_CHRONICLE'
        );
    END IF;
END
$$;

-- ============================================================================
-- 2. WORLD LOD, SPATIAL GRAPH, CANON & EVENTS (Tables 1-4)
-- ============================================================================

-- 1. world_nodes: Hierarchical Lazy LOD L0..L6 using PostgreSQL ltree
CREATE TABLE IF NOT EXISTS world_nodes (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                    TEXT NOT NULL UNIQUE,
    name                    TEXT NOT NULL,
    lod_level               lod_level_enum NOT NULL,
    path                    LTREE NOT NULL UNIQUE,
    parent_id               UUID REFERENCES world_nodes(id) ON DELETE RESTRICT,
    lod_state               lod_state_enum NOT NULL DEFAULT 'UNSEEDED',
    mutability_zone         mutability_zone_enum NOT NULL DEFAULT 'CIVILIZED_FRONTIER',
    is_instanced_template   BOOLEAN NOT NULL DEFAULT FALSE,
    is_player_founded       BOOLEAN NOT NULL DEFAULT FALSE,
    founded_by_faction_id   UUID,

    -- Deterministic Skeleton vs Semantic Skin
    seed_hash               BIGINT NOT NULL,
    skeleton_json           JSONB NOT NULL DEFAULT '{}'::jsonb,
    skin_json               JSONB NOT NULL DEFAULT '{}'::jsonb,
    constraint_envelope     JSONB NOT NULL DEFAULT '{}'::jsonb,
    ambient_flags_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
    ambient_mana_density    NUMERIC(8, 3) NOT NULL DEFAULT 10.000
                            CHECK (ambient_mana_density BETWEEN 0.500 AND 200.000),

    -- Concurrency, Temporal Fog of War & Lazy Catch-Up
    room_epoch              BIGINT NOT NULL DEFAULT 1,
    room_seq                BIGINT NOT NULL DEFAULT 0,
    macro_tick_version      BIGINT NOT NULL DEFAULT 0,
    last_visited_at         TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_world_nodes_path_gist ON world_nodes USING GIST (path);
CREATE INDEX IF NOT EXISTS idx_world_nodes_parent ON world_nodes (parent_id);
CREATE INDEX IF NOT EXISTS idx_world_nodes_state ON world_nodes (lod_level, lod_state);
CREATE INDEX IF NOT EXISTS idx_world_nodes_flags_gin ON world_nodes USING GIN (ambient_flags_json);

-- 2. world_edges: Parent-owned Shared Edge Contracts
CREATE TABLE IF NOT EXISTS world_edges (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_parent_id         UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    from_node_id            UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    to_node_id              UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    edge_type               TEXT NOT NULL,
    direction_hint          TEXT,
    is_bidirectional        BOOLEAN NOT NULL DEFAULT TRUE,
    travel_seconds_realtime INTEGER NOT NULL DEFAULT 5 CHECK (travel_seconds_realtime >= 0),
    rumor_latency_seconds   INTEGER NOT NULL DEFAULT 300 CHECK (rumor_latency_seconds >= 0),
    contract_json           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (from_node_id, to_node_id, edge_type)
);

CREATE INDEX IF NOT EXISTS idx_world_edges_from ON world_edges (from_node_id);
CREATE INDEX IF NOT EXISTS idx_world_edges_to ON world_edges (to_node_id);

-- 3. canonical_facts: Bi-temporal scoped canonical truth
CREATE TABLE IF NOT EXISTS canonical_facts (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_node_id           UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    fact_key                TEXT NOT NULL,
    fact_statement          TEXT NOT NULL,
    salience                SMALLINT NOT NULL DEFAULT 50 CHECK (salience BETWEEN 1 AND 100),
    is_public_knowledge     BOOLEAN NOT NULL DEFAULT TRUE,
    source_event_id         UUID,
    valid_from              TIMESTAMPTZ NOT NULL DEFAULT now(),
    valid_to                TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_canonical_facts_active
    ON canonical_facts (scope_node_id, salience DESC)
    WHERE valid_to IS NULL;

-- 4. world_events: Append-only event ledger + pgvector semantic search
CREATE TABLE IF NOT EXISTS world_events (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    node_id                 UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    event_type              TEXT NOT NULL,
    severity                SMALLINT NOT NULL DEFAULT 1 CHECK (severity BETWEEN 1 AND 5),
    actor_ids               UUID[] NOT NULL DEFAULT '{}',
    witness_ids             UUID[] NOT NULL DEFAULT '{}',
    summary_prose           TEXT NOT NULL,
    payload_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
    embedding               VECTOR(1536),
    propagated_up_to_level  lod_level_enum,
    occurred_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_world_events_node_time ON world_events (node_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_world_events_embedding_hnsw ON world_events
    USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

-- ============================================================================
-- 3. FACTIONS, NPCS & PLAYERS (Tables 5-10)
-- ============================================================================

-- 5. factions: NPC Factions & Player-Founded Guilds
CREATE TABLE IF NOT EXISTS factions (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                    TEXT NOT NULL UNIQUE,
    is_player_founded       BOOLEAN NOT NULL DEFAULT FALSE,
    leader_player_id        UUID,
    leader_npc_id           UUID,
    ideology_json           JSONB NOT NULL DEFAULT '{}'::jsonb,
    treasury_resources_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    influence_score         INTEGER NOT NULL DEFAULT 100 CHECK (influence_score >= 0),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_world_nodes_faction'
    ) THEN
        ALTER TABLE world_nodes
            ADD CONSTRAINT fk_world_nodes_faction
            FOREIGN KEY (founded_by_faction_id) REFERENCES factions(id) ON DELETE SET NULL;
    END IF;
END
$$;

-- 6. faction_territories: Territorial Control & 1:1 Real-Time Siege Windows
CREATE TABLE IF NOT EXISTS faction_territories (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    faction_id              UUID NOT NULL REFERENCES factions(id) ON DELETE CASCADE,
    node_id                 UUID NOT NULL UNIQUE REFERENCES world_nodes(id) ON DELETE CASCADE,
    control_strength        INTEGER NOT NULL DEFAULT 100 CHECK (control_strength BETWEEN 0 AND 1000),
    garrison_strength       INTEGER NOT NULL DEFAULT 100 CHECK (garrison_strength >= 0),
    contest_state           TEXT NOT NULL DEFAULT 'STABLE'
                            CHECK (contest_state IN ('STABLE', 'PRESSURED', 'SIEGE_WARNING', 'ACTIVE_SIEGE', 'REBUILDING')),
    tax_rate_bps            INTEGER NOT NULL DEFAULT 500 CHECK (tax_rate_bps BETWEEN 0 AND 5000),
    contested_by_faction_id UUID REFERENCES factions(id) ON DELETE SET NULL,
    siege_window_start_at   TIMESTAMPTZ,
    siege_window_end_at     TIMESTAMPTZ,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_faction_territories_faction ON faction_territories (faction_id);

-- 7. npcs: 3-Tier Lazy NPCs + Mortality & Apprentice/Heir Succession
CREATE TABLE IF NOT EXISTS npcs (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    home_node_id            UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    current_node_id         UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    faction_id              UUID REFERENCES factions(id) ON DELETE SET NULL,
    npc_lod                 npc_lod_enum NOT NULL DEFAULT 'STUB',
    name                    TEXT NOT NULL,
    role_title              TEXT NOT NULL,
    persona_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
    capabilities_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
    public_memory_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_alive                BOOLEAN NOT NULL DEFAULT TRUE,
    died_at                 TIMESTAMPTZ,
    death_cause_event_id    UUID REFERENCES world_events(id) ON DELETE SET NULL,
    successor_npc_id        UUID REFERENCES npcs(id) ON DELETE SET NULL,
    version                 BIGINT NOT NULL DEFAULT 1,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_npcs_current_alive ON npcs (current_node_id) WHERE is_alive = TRUE;

-- 8. players: Core Player Profiles (Transport-Agnostic Web Auth + Fog of War)
CREATE TABLE IF NOT EXISTS players (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    handle                  TEXT NOT NULL UNIQUE,
    character_name          TEXT NOT NULL,
    auth_subject_id         TEXT NOT NULL UNIQUE,
    current_node_id         UUID NOT NULL REFERENCES world_nodes(id) ON DELETE RESTRICT,
    joined_room_seq         BIGINT NOT NULL DEFAULT 0,
    sub_locale_tag          TEXT,
    faction_id              UUID REFERENCES factions(id) ON DELETE SET NULL,
    origin_hook             TEXT NOT NULL,
    pvp_opt_in              BOOLEAN NOT NULL DEFAULT FALSE,
    is_alive                BOOLEAN NOT NULL DEFAULT TRUE,
    shadow_shard_id         TEXT,
    tier_plan               TEXT NOT NULL DEFAULT 'ALPHA_INVITE',
    monthly_llm_cents_used  INTEGER NOT NULL DEFAULT 0 CHECK (monthly_llm_cents_used >= 0),
    currency_copper         BIGINT NOT NULL DEFAULT 0 CHECK (currency_copper >= 0),
    inventory_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
    capabilities_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_login_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_players_current_node ON players (current_node_id);

-- 9. player_hidden_physics: Semi-Quantitative Physics Hidden from Web UI
CREATE TABLE IF NOT EXISTS player_hidden_physics (
    player_id               UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    core_density            NUMERIC(8, 3) NOT NULL DEFAULT 12.000 CHECK (core_density BETWEEN 1.000 AND 500.000),
    mana_reserve            NUMERIC(10, 3) NOT NULL DEFAULT 100.000 CHECK (mana_reserve >= 0),
    mana_max                NUMERIC(10, 3) NOT NULL DEFAULT 100.000 CHECK (mana_max > 0),
    channel_tolerance       NUMERIC(8, 3) NOT NULL DEFAULT 18.000 CHECK (channel_tolerance > 0),
    channel_heat            NUMERIC(8, 3) NOT NULL DEFAULT 0.000 CHECK (channel_heat >= 0),
    body_integrity          NUMERIC(6, 2) NOT NULL DEFAULT 100.00 CHECK (body_integrity BETWEEN 0 AND 100),
    stamina_reserve         NUMERIC(8, 2) NOT NULL DEFAULT 100.00 CHECK (stamina_reserve >= 0),
    toxicity_load           NUMERIC(6, 2) NOT NULL DEFAULT 0.00 CHECK (toxicity_load BETWEEN 0 AND 100),
    active_wounds_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
    tags_json               JSONB NOT NULL DEFAULT '[]'::jsonb,
    version                 BIGINT NOT NULL DEFAULT 1,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_mana_bounds CHECK (mana_reserve <= mana_max * 1.25)
);

-- 10. npc_player_relations: 3-Layer Memory Isolation preventing Memory Poisoning
CREATE TABLE IF NOT EXISTS npc_player_relations (
    npc_id                  UUID NOT NULL REFERENCES npcs(id) ON DELETE CASCADE,
    player_id               UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    trust_score             SMALLINT NOT NULL DEFAULT 0 CHECK (trust_score BETWEEN -100 AND 100),
    fear_score              SMALLINT NOT NULL DEFAULT 0 CHECK (fear_score BETWEEN 0 AND 100),
    respect_score           SMALLINT NOT NULL DEFAULT 0 CHECK (respect_score BETWEEN -100 AND 100),
    private_memories_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_interaction_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (npc_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_npc_player_rel_player ON npc_player_relations (player_id);

-- ============================================================================
-- 4. AXIOMS, PRECEDENTS, 1-OF-1 UNIQUES & VERDICT AUDIT (Tables 11-15)
-- ============================================================================

-- 11. world_axioms: Author-Defined First-Principles Constitution (AX-01..AX-07)
CREATE TABLE IF NOT EXISTS world_axioms (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    axiom_code              TEXT NOT NULL UNIQUE,
    title                   TEXT NOT NULL,
    version                 INTEGER NOT NULL DEFAULT 1,
    priority_order          SMALLINT NOT NULL DEFAULT 10,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    constitution_text       TEXT NOT NULL,
    hard_bounds_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. precedent_registry: Frozen Emergent Physics Precedents + Compiled Fast-Path
CREATE TABLE IF NOT EXISTS precedent_registry (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    precedent_code          TEXT NOT NULL UNIQUE,
    title                   TEXT NOT NULL,
    status                  precedent_status_enum NOT NULL DEFAULT 'PROPOSED',
    axiom_codes             TEXT[] NOT NULL,
    phenomenon_description  TEXT NOT NULL,
    conservation_formula    JSONB NOT NULL,
    compiled_fast_path_json JSONB,
    discoverer_player_id    UUID REFERENCES players(id) ON DELETE SET NULL,
    discovered_at_node_id   UUID REFERENCES world_nodes(id) ON DELETE SET NULL,
    embedding               VECTOR(1536) NOT NULL,
    hit_count               BIGINT NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    frozen_at               TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_precedent_status
    ON precedent_registry (status)
    WHERE status = 'FROZEN_CANON';
CREATE INDEX IF NOT EXISTS idx_precedent_embedding_hnsw ON precedent_registry
    USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

-- 13. world_uniques: Global ACID 1-of-1 Ability Registry (CAS + Partial Unique)
CREATE TABLE IF NOT EXISTS world_uniques (
    unique_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                    TEXT NOT NULL UNIQUE,
    name                    TEXT NOT NULL UNIQUE,
    exempted_axiom_code     TEXT NOT NULL REFERENCES world_axioms(axiom_code),
    state                   unique_state_enum NOT NULL DEFAULT 'FORGING_SANDBOX',
    owner_player_id         UUID REFERENCES players(id) ON DELETE RESTRICT,
    manifested_node_id      UUID REFERENCES world_nodes(id) ON DELETE SET NULL,

    -- Two-Layer Dynamic DSL Card (D10)
    dsl_kernel_json         JSONB NOT NULL,
    power_budget_score      SMALLINT NOT NULL CHECK (power_budget_score BETWEEN 1 AND 150),
    weakness_json           JSONB NOT NULL,
    lore_prose              TEXT NOT NULL,

    -- Concurrency CAS & 30-60 Day Dormancy Safety Valve (D11)
    version                 BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
    attuned_at              TIMESTAMPTZ,
    last_active_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    dormancy_days           INTEGER NOT NULL DEFAULT 45 CHECK (dormancy_days BETWEEN 30 AND 60),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_unique_owner_state CHECK (
        (state IN ('ATTUNED', 'DORMANT_GRACE') AND owner_player_id IS NOT NULL AND manifested_node_id IS NULL)
        OR (state = 'MANIFESTED_WORLD' AND owner_player_id IS NULL AND manifested_node_id IS NOT NULL)
        OR (state IN ('FORGING_SANDBOX', 'UNMANIFESTED_POOL', 'RECLAIMED_SEEDING') AND owner_player_id IS NULL)
    ),
    CONSTRAINT chk_unique_weakness_present CHECK (
        jsonb_typeof(weakness_json) = 'object' AND weakness_json <> '{}'::jsonb
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_world_uniques_one_active_per_player
    ON world_uniques (owner_player_id)
    WHERE owner_player_id IS NOT NULL AND state IN ('ATTUNED', 'DORMANT_GRACE');

CREATE INDEX IF NOT EXISTS idx_world_uniques_dormancy_scan
    ON world_uniques (last_active_at)
    WHERE state IN ('ATTUNED', 'DORMANT_GRACE');

-- 14. unique_lineage_ledger: Immutable Ownership History & "Former Bearer" Records
CREATE TABLE IF NOT EXISTS unique_lineage_ledger (
    id                      BIGSERIAL PRIMARY KEY,
    unique_id               UUID NOT NULL REFERENCES world_uniques(unique_id) ON DELETE RESTRICT,
    event_type              TEXT NOT NULL,
    from_player_id          UUID REFERENCES players(id) ON DELETE SET NULL,
    to_player_id            UUID REFERENCES players(id) ON DELETE SET NULL,
    node_id                 UUID REFERENCES world_nodes(id) ON DELETE SET NULL,
    chronicle_note          TEXT NOT NULL,
    occurred_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_unique_lineage_uid
    ON unique_lineage_ledger (unique_id, occurred_at DESC);

-- 15. verdict_audit_log: Immutable Hidden Mechanical Ledger (Counterweight to Pure Prose)
CREATE TABLE IF NOT EXISTS verdict_audit_log (
    id                      BIGSERIAL PRIMARY KEY,
    room_id                 UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    room_epoch              BIGINT NOT NULL,
    room_seq                BIGINT NOT NULL,
    tick_batch_id           UUID NOT NULL,
    actor_ids               UUID[] NOT NULL,
    lane                    verdict_lane_enum NOT NULL,
    raw_inputs_json         JSONB NOT NULL,
    intent_json             JSONB NOT NULL,
    conservation_check      JSONB,
    position                bitd_position_enum,
    effect                  bitd_effect_enum,
    csprng_roll             JSONB,
    state_diff_patch        JSONB NOT NULL,
    prose_output            TEXT NOT NULL,
    llm_cost_micro_usd      INTEGER NOT NULL DEFAULT 0,
    total_latency_ms        INTEGER NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verdict_audit_room
    ON verdict_audit_log (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verdict_audit_actors_gin
    ON verdict_audit_log USING GIN (actor_ids);

-- ============================================================================
-- 5. OPERATIONAL & PER-PLAYER FOG-OF-WAR CHRONICLE TABLES (Tables 16-18)
-- ============================================================================

-- 16. room_public_narration: Normalized 90% Shared Public Prose per (room_id, room_seq)
CREATE TABLE IF NOT EXISTS room_public_narration (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id                 UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    room_seq                BIGINT NOT NULL,
    tick_batch_id           UUID NOT NULL,
    public_prose_text       TEXT NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (room_id, room_seq)
);

-- 17. player_chronicle_entries: Per-Player Isolated Timeline with BIGSERIAL Cursor
CREATE TABLE IF NOT EXISTS player_chronicle_entries (
    id                      BIGSERIAL PRIMARY KEY,
    player_id               UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    room_id                 UUID NOT NULL REFERENCES world_nodes(id) ON DELETE CASCADE,
    room_seq                BIGINT NOT NULL,
    entry_kind              chronicle_entry_kind_enum NOT NULL,
    public_narration_id     UUID REFERENCES room_public_narration(id) ON DELETE SET NULL,
    private_prose_text      TEXT,
    player_input_echo       TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_chronicle_has_content CHECK (
        public_narration_id IS NOT NULL OR private_prose_text IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_player_chronicle_cursor
    ON player_chronicle_entries (player_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_player_chronicle_room_seq
    ON player_chronicle_entries (player_id, room_id, room_seq DESC);

-- 18. llm_usage_ledger: Real-Time Token Telemetry & Studio Spend Circuit Breaker
CREATE TABLE IF NOT EXISTS llm_usage_ledger (
    id                      BIGSERIAL PRIMARY KEY,
    player_id               UUID REFERENCES players(id) ON DELETE SET NULL,
    room_id                 UUID REFERENCES world_nodes(id) ON DELETE SET NULL,
    provider                TEXT NOT NULL,
    model_id                TEXT NOT NULL,
    purpose                 TEXT NOT NULL,
    input_tokens            INTEGER NOT NULL DEFAULT 0,
    cached_read_tokens      INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens      INTEGER NOT NULL DEFAULT 0,
    output_tokens           INTEGER NOT NULL DEFAULT 0,
    thinking_tokens         INTEGER NOT NULL DEFAULT 0,
    cost_micro_usd          INTEGER NOT NULL DEFAULT 0,
    latency_ms              INTEGER NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_llm_usage_time ON llm_usage_ledger (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_usage_player_month
    ON llm_usage_ledger (player_id, created_at DESC);
