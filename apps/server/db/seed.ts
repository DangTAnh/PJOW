import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  CANONICAL_FACTS_SEED,
  FACTION_TERRITORIES_SEED,
  LAUNCH_FACTIONS_SEED,
  LAUNCH_NPCS_SEED,
  WORLD_AXIOMS_SEED,
  WORLD_EDGES_SEED,
  WORLD_NODES_SEED,
} from './seed-data.js';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_DATABASE_URL = 'postgresql://pjow:pjow_dev_password@localhost:5432/pjow';

export interface SeedSummary {
  axioms: number;
  factions: number;
  worldNodes: number;
  worldEdges: number;
  factionTerritories: number;
  npcs: number;
  canonicalFacts: number;
}

/**
 * Idempotently seeds AX-01..AX-07, Launch Country L1 (Valdris March),
 * 4 Regions (L2), 2 Core Hubs (L3), starting Districts/Villages/POIs/Rooms,
 * world_edges, 4 launch factions, territories, NPCs, and canonical_facts.
 */
export async function runSeed(existingPool?: pg.Pool): Promise<SeedSummary> {
  const pool =
    existingPool ??
    new Pool({
      connectionString: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
    });
  const shouldClose = !existingPool;

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. World Axioms (AX-01..AX-07)
      for (const ax of WORLD_AXIOMS_SEED) {
        await client.query(
          `
          INSERT INTO world_axioms (axiom_code, title, priority_order, constitution_text, hard_bounds_json)
          VALUES ($1, $2, $3, $4, $5::jsonb)
          ON CONFLICT (axiom_code) DO UPDATE SET
            title = EXCLUDED.title,
            priority_order = EXCLUDED.priority_order,
            constitution_text = EXCLUDED.constitution_text,
            hard_bounds_json = EXCLUDED.hard_bounds_json,
            updated_at = now();
          `,
          [
            ax.axiomCode,
            ax.title,
            ax.priorityOrder,
            ax.constitutionText,
            JSON.stringify(ax.hardBoundsJson),
          ],
        );
      }

      // 2. Launch Factions
      const factionIds = new Map<string, string>();
      for (const faction of LAUNCH_FACTIONS_SEED) {
        const res = await client.query<{ id: string }>(
          `
          INSERT INTO factions (name, is_player_founded, ideology_json, treasury_resources_json, influence_score)
          VALUES ($1, FALSE, $2::jsonb, $3::jsonb, $4)
          ON CONFLICT (name) DO UPDATE SET
            ideology_json = EXCLUDED.ideology_json,
            treasury_resources_json = EXCLUDED.treasury_resources_json,
            influence_score = EXCLUDED.influence_score,
            updated_at = now()
          RETURNING id;
          `,
          [
            faction.name,
            JSON.stringify(faction.ideologyJson),
            JSON.stringify(faction.treasuryResourcesJson),
            faction.influenceScore,
          ],
        );
        if (res.rows[0]) {
          factionIds.set(faction.name, res.rows[0].id);
        }
      }

      // 3. World Nodes (L0 -> L6 in parent-first order)
      const nodeIds = new Map<string, string>();
      for (const node of WORLD_NODES_SEED) {
        const parentId = node.parentSlug ? (nodeIds.get(node.parentSlug) ?? null) : null;
        const res = await client.query<{ id: string }>(
          `
          INSERT INTO world_nodes (
            slug, name, lod_level, path, parent_id, lod_state, mutability_zone,
            seed_hash, skeleton_json, skin_json, constraint_envelope, ambient_flags_json,
            ambient_mana_density
          )
          VALUES ($1, $2, $3::lod_level_enum, $4::ltree, $5, $6::lod_state_enum, $7::mutability_zone_enum,
                  $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13)
          ON CONFLICT (slug) DO UPDATE SET
            name = EXCLUDED.name,
            lod_state = EXCLUDED.lod_state,
            mutability_zone = EXCLUDED.mutability_zone,
            skeleton_json = EXCLUDED.skeleton_json,
            skin_json = EXCLUDED.skin_json,
            constraint_envelope = EXCLUDED.constraint_envelope,
            ambient_flags_json = EXCLUDED.ambient_flags_json,
            ambient_mana_density = EXCLUDED.ambient_mana_density,
            updated_at = now()
          RETURNING id;
          `,
          [
            node.slug,
            node.name,
            node.lodLevel,
            node.path,
            parentId,
            node.lodState,
            node.mutabilityZone,
            node.seedHash,
            JSON.stringify(node.skeletonJson),
            JSON.stringify(node.skinJson),
            JSON.stringify(node.constraintEnvelope),
            JSON.stringify(node.ambientFlagsJson),
            node.ambientManaDensity,
          ],
        );
        if (res.rows[0]) {
          nodeIds.set(node.slug, res.rows[0].id);
        }
      }

      // 4. World Edges
      for (const edge of WORLD_EDGES_SEED) {
        const ownerParentId = nodeIds.get(edge.ownerParentSlug);
        const fromId = nodeIds.get(edge.fromSlug);
        const toId = nodeIds.get(edge.toSlug);
        if (!ownerParentId || !fromId || !toId) {
          throw new Error(`Missing world_node reference for edge ${edge.fromSlug} -> ${edge.toSlug}`);
        }
        await client.query(
          `
          INSERT INTO world_edges (
            owner_parent_id, from_node_id, to_node_id, edge_type, direction_hint,
            is_bidirectional, travel_seconds_realtime, rumor_latency_seconds, contract_json
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
          ON CONFLICT (from_node_id, to_node_id, edge_type) DO UPDATE SET
            direction_hint = EXCLUDED.direction_hint,
            travel_seconds_realtime = EXCLUDED.travel_seconds_realtime,
            rumor_latency_seconds = EXCLUDED.rumor_latency_seconds,
            contract_json = EXCLUDED.contract_json;
          `,
          [
            ownerParentId,
            fromId,
            toId,
            edge.edgeType,
            edge.directionHint,
            edge.isBidirectional,
            edge.travelSecondsRealtime,
            edge.rumorLatencySeconds,
            JSON.stringify(edge.contractJson),
          ],
        );
      }

      // 5. Faction Territories
      for (const terr of FACTION_TERRITORIES_SEED) {
        const factionId = factionIds.get(terr.factionName);
        const nodeId = nodeIds.get(terr.nodeSlug);
        const contestedById = terr.contestedByFactionName
          ? (factionIds.get(terr.contestedByFactionName) ?? null)
          : null;
        if (!factionId || !nodeId) {
          throw new Error(`Missing territory reference for ${terr.factionName} -> ${terr.nodeSlug}`);
        }
        await client.query(
          `
          INSERT INTO faction_territories (
            faction_id, node_id, control_strength, garrison_strength,
            contest_state, tax_rate_bps, contested_by_faction_id
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT (node_id) DO UPDATE SET
            faction_id = EXCLUDED.faction_id,
            control_strength = EXCLUDED.control_strength,
            garrison_strength = EXCLUDED.garrison_strength,
            contest_state = EXCLUDED.contest_state,
            tax_rate_bps = EXCLUDED.tax_rate_bps,
            contested_by_faction_id = EXCLUDED.contested_by_faction_id,
            updated_at = now();
          `,
          [
            factionId,
            nodeId,
            terr.controlStrength,
            terr.garrisonStrength,
            terr.contestState,
            terr.taxRateBps,
            contestedById,
          ],
        );
      }

      // 6. Launch NPCs (insert/upsert by (name, home_node_id) idempotently)
      const npcIds = new Map<string, string>();
      for (const npc of LAUNCH_NPCS_SEED) {
        const homeNodeId = nodeIds.get(npc.homeNodeSlug);
        const currentNodeId = nodeIds.get(npc.currentNodeSlug);
        const factionId = npc.factionName ? (factionIds.get(npc.factionName) ?? null) : null;
        const successorId = npc.successorOfSlug ? (npcIds.get(npc.successorOfSlug) ?? null) : null;
        if (!homeNodeId || !currentNodeId) {
          throw new Error(`Missing node reference for NPC ${npc.name}`);
        }

        const existing = await client.query<{ id: string }>(
          `SELECT id FROM npcs WHERE name = $1 AND home_node_id = $2 LIMIT 1`,
          [npc.name, homeNodeId],
        );

        if (existing.rows[0]) {
          const id = existing.rows[0].id;
          await client.query(
            `
            UPDATE npcs
            SET current_node_id = $2,
                faction_id = $3,
                npc_lod = $4::npc_lod_enum,
                role_title = $5,
                persona_json = $6::jsonb,
                capabilities_json = $7::jsonb,
                successor_npc_id = $8,
                updated_at = now()
            WHERE id = $1;
            `,
            [
              id,
              currentNodeId,
              factionId,
              npc.npcLod,
              npc.roleTitle,
              JSON.stringify(npc.personaJson),
              JSON.stringify(npc.capabilitiesJson),
              successorId,
            ],
          );
          npcIds.set(npc.slug, id);
        } else {
          const inserted = await client.query<{ id: string }>(
            `
            INSERT INTO npcs (
              home_node_id, current_node_id, faction_id, npc_lod, name, role_title,
              persona_json, capabilities_json, successor_npc_id
            )
            VALUES ($1, $2, $3, $4::npc_lod_enum, $5, $6, $7::jsonb, $8::jsonb, $9)
            RETURNING id;
            `,
            [
              homeNodeId,
              currentNodeId,
              factionId,
              npc.npcLod,
              npc.name,
              npc.roleTitle,
              JSON.stringify(npc.personaJson),
              JSON.stringify(npc.capabilitiesJson),
              successorId,
            ],
          );
          if (inserted.rows[0]) {
            npcIds.set(npc.slug, inserted.rows[0].id);
          }
        }
      }

      // 7. Canonical Facts (idempotent by (scope_node_id, fact_key))
      for (const fact of CANONICAL_FACTS_SEED) {
        const scopeNodeId = nodeIds.get(fact.scopeNodeSlug);
        if (!scopeNodeId) {
          throw new Error(`Missing scope_node for canonical fact ${fact.factKey}`);
        }
        const existingFact = await client.query<{ id: string }>(
          `SELECT id FROM canonical_facts WHERE scope_node_id = $1 AND fact_key = $2 AND valid_to IS NULL LIMIT 1`,
          [scopeNodeId, fact.factKey],
        );
        if (existingFact.rows[0]) {
          await client.query(
            `UPDATE canonical_facts SET fact_statement = $2, salience = $3, is_public_knowledge = $4 WHERE id = $1`,
            [existingFact.rows[0].id, fact.factStatement, fact.salience, fact.isPublicKnowledge],
          );
        } else {
          await client.query(
            `
            INSERT INTO canonical_facts (scope_node_id, fact_key, fact_statement, salience, is_public_knowledge)
            VALUES ($1, $2, $3, $4, $5);
            `,
            [
              scopeNodeId,
              fact.factKey,
              fact.factStatement,
              fact.salience,
              fact.isPublicKnowledge,
            ],
          );
        }
      }

      await client.query('COMMIT');

      return {
        axioms: WORLD_AXIOMS_SEED.length,
        factions: LAUNCH_FACTIONS_SEED.length,
        worldNodes: WORLD_NODES_SEED.length,
        worldEdges: WORLD_EDGES_SEED.length,
        factionTerritories: FACTION_TERRITORIES_SEED.length,
        npcs: LAUNCH_NPCS_SEED.length,
        canonicalFacts: CANONICAL_FACTS_SEED.length,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } finally {
    if (shouldClose) {
      await pool.end();
    }
  }
}

const isCli =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCli) {
  runSeed()
    .then((summary) => {
      console.log('[db:seed] Seeded launch world:', JSON.stringify(summary));
    })
    .catch((err: unknown) => {
      console.error('[db:seed] Failed:', err);
      process.exitCode = 1;
    });
}
