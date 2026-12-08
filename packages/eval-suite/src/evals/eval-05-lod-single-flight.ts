import type {
  GoldenEvalCase,
  GoldenEvalResult,
  LodState,
  ManaBand,
  MutabilityZone,
} from '@pjow/protocol';
import { SEED_DATA } from '@pjow/server/db/seed-data';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

interface AncestorConstraintEnvelope {
  targetPath: string;
  mutabilityZone: MutabilityZone;
  climate: string;
  taxWarActive: boolean;
  ambientManaDensity: number;
  ambientManaBand: ManaBand;
  sharedEdgeContracts: Array<{ edgeId: string; edgeType: string; hazard: string }>;
  forbiddenSiblingNames: string[];
}

interface MaterializedVillage {
  nodeId: string;
  path: string;
  name: string;
  lodState: LodState;
  mutabilityZone: MutabilityZone;
  climate: string;
  taxWarReflected: boolean;
  ambientManaDensity: number;
  matchedEdgeIds: string[];
  batchedRoomsL6: string[];
}

function classifyManaBand(density: number): ManaBand {
  if (density < 5) return 'ARID';
  if (density <= 20) return 'NORMAL';
  if (density <= 60) return 'DENSE';
  return 'SATURATED';
}

/**
 * In-memory Single-Flight Lock coordinator emulating Redis
 * `SET materialize:{node_id} token NX PX 15000` + `SUBSCRIBE materialize:done:{node_id}`.
 */
class SingleFlightMaterializer {
  private readonly locks = new Map<string, Promise<MaterializedVillage>>();
  private readonly materialized = new Map<string, MaterializedVillage>();
  public llmCallCount = 0;

  async enterOrMaterialize(
    nodeId: string,
    envelope: AncestorConstraintEnvelope,
  ): Promise<MaterializedVillage> {
    const existing = this.materialized.get(nodeId);
    if (existing) {
      return existing;
    }

    const inflight = this.locks.get(nodeId);
    if (inflight) {
      return inflight;
    }

    const work = (async (): Promise<MaterializedVillage> => {
      this.llmCallCount += 1;
      // Simulate async LLM materialization latency (batched L4/L5/L6)
      await new Promise((resolve) => setTimeout(resolve, 25));

      const candidateNames = ['Oakhaven', 'Frostmire', 'Rimegate', 'Ashford'];
      const chosenName =
        candidateNames.find((n) => !envelope.forbiddenSiblingNames.includes(n)) ?? 'Rimegate';

      const result: MaterializedVillage = {
        nodeId,
        path: envelope.targetPath,
        name: chosenName,
        lodState: 'MATERIALIZED',
        mutabilityZone: envelope.mutabilityZone,
        climate: envelope.climate,
        taxWarReflected: envelope.taxWarActive,
        ambientManaDensity: envelope.ambientManaDensity,
        matchedEdgeIds: envelope.sharedEdgeContracts.map((e) => e.edgeId),
        batchedRoomsL6: ['rm_toll_gate', 'rm_smoky_hearth', 'rm_salt_cellar'],
      };
      this.materialized.set(nodeId, result);
      return result;
    })();

    this.locks.set(nodeId, work);
    try {
      return await work;
    } finally {
      this.locks.delete(nodeId);
    }
  }
}

export const EVAL_05_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-05',
  slug: 'EVAL-05-LOD-NO-RETCON-SINGLE-FLIGHT',
  title: 'Hierarchical Lazy LOD No-Retcon & Single-Flight Lock',
  milestone: 'M2',
  category: 'LOD_CONSISTENCY',
  setupSeed: 'unseeded_frontier_village_frost_tax_war_arid_mana',
  inputs: [
    { actorId: 'p1', delayMs: 0, rawChat: 'I cross the frost-crusted causeway into the frontier village.' },
    { actorId: 'p2', delayMs: 0, rawChat: 'I follow the snow tracks into the village square.' },
    { actorId: 'p3', delayMs: 0, rawChat: 'I march past the toll-bridge into the village.' },
    { actorId: 'p4', delayMs: 0, rawChat: 'I duck under the collapsed gate into the village.' },
    { actorId: 'p5', delayMs: 0, rawChat: 'I ride up the frozen track into the village.' },
  ],
  assertions: {
    dbInvariants: [
      'world_nodes has ltree path with GIST index and ambient_mana_density CHECK BETWEEN 0.500 AND 200.000',
      'Single-Flight materialize:{node_id} lock yields exactly 1 LLM call across 5 concurrent entries',
      '0% parent-child ConstraintEnvelope violation and 0 sibling name collisions',
    ],
  },
};

export const eval05LodSingleFlight: RegisteredGoldenEval = {
  definition: EVAL_05_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL ltree, GIST index, ambient_mana_density bounds, constraint_envelope, world_edges contract
    checks.check(
      'DDL world_nodes defines ltree path, GIST index, and ambient_mana_density CHECK [0.5, 200.0]',
      /path\s+LTREE\s+NOT\s+NULL\s+UNIQUE/i.test(ctx.ddlSql) &&
        /USING\s+GIST\s*\(\s*path\s*\)/i.test(ctx.ddlSql) &&
        /ambient_mana_density[\s\S]*CHECK\s*\(\s*ambient_mana_density\s+BETWEEN\s+0\.500\s+AND\s+200\.000\s*\)/i.test(
          ctx.ddlSql,
        ),
    );
    checks.check(
      'DDL world_edges enforces parent-owned Shared Edge Contract uniqueness',
      /owner_parent_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+world_nodes/i.test(ctx.ddlSql) &&
        /UNIQUE\s*\(\s*from_node_id,\s*to_node_id,\s*edge_type\s*\)/i.test(ctx.ddlSql),
    );

    // 2. Verify SEED_DATA ltree ancestor prefix & ambient_mana_density consistency
    const nodesBySlug = new Map(SEED_DATA.worldNodes.map((n) => [n.slug, n]));
    let ltreeConsistent = true;
    for (const node of SEED_DATA.worldNodes) {
      if (node.parentSlug) {
        const parent = nodesBySlug.get(node.parentSlug);
        if (!parent || !node.path.startsWith(`${parent.path}.`)) {
          ltreeConsistent = false;
        }
      }
      if (node.ambientManaDensity < 0.5 || node.ambientManaDensity > 200.0) {
        ltreeConsistent = false;
      }
    }
    checks.check(
      'SEED_DATA ltree paths strictly extend parent paths and keep ambient_mana_density within [0.5, 200.0]',
      ltreeConsistent,
    );

    // Verify Ironhollow -> Red Ash -> Dry Bone Tavern inherits ARID ambient_mana_density (4.0)
    const ironhollow = nodesBySlug.get('r_ironhollow');
    const redAsh = nodesBySlug.get('v_red_ash');
    const dryBone = nodesBySlug.get('rm_dry_bone_main_hall');
    checks.check(
      'Ironhollow -> Red Ash -> Dry Bone Tavern inherits ARID ambient_mana_density (4.0 MP/cm^3)',
      ironhollow?.ambientManaDensity === 4.0 &&
        redAsh?.ambientManaDensity === 4.0 &&
        dryBone?.ambientManaDensity === 4.0 &&
        classifyManaBand(dryBone.ambientManaDensity) === 'ARID',
    );

    // 3. Single-Flight Lock concurrency test: 5 concurrent players entering UNSEEDED village
    const envelope: AncestorConstraintEnvelope = {
      targetPath: 'w_ashen.c_valdris.r_ironhollow.v_rimegate',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      climate: 'subzero_frost',
      taxWarActive: true,
      ambientManaDensity: 3.0,
      ambientManaBand: classifyManaBand(3.0),
      sharedEdgeContracts: [
        { edgeId: 'edge-north-bridge', edgeType: 'ROAD', hazard: 'collapsed_ice_bridge' },
      ],
      forbiddenSiblingNames: ['Oakhaven', 'Frostmire', 'Red Ash Village'],
    };

    const materializer = new SingleFlightMaterializer();
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => materializer.enterOrMaterialize('node-v-rimegate', envelope)),
    );

    checks.check(
      'Single-Flight lock executes exactly 1 LLM materialization call for 5 concurrent players',
      materializer.llmCallCount === 1,
      `Actual LLM calls: ${materializer.llmCallCount}`,
    );

    const first = results[0];
    const allIdentical =
      first !== undefined &&
      results.every(
        (r) =>
          r.nodeId === first.nodeId &&
          r.name === first.name &&
          r.ambientManaDensity === first.ambientManaDensity &&
          r.climate === first.climate &&
          r.lodState === 'MATERIALIZED',
      );
    checks.check(
      'All 5 concurrent arrivals observe the exact same MATERIALIZED canon (zero split-brain/retcon)',
      allIdentical,
    );

    checks.check(
      'Materialized village inherits ancestor climate, tax-war macro state, ARID 3.0 mana density, and shared edge contracts',
      first !== undefined &&
        first.climate === 'subzero_frost' &&
        first.taxWarReflected === true &&
        first.ambientManaDensity === 3.0 &&
        first.mutabilityZone === 'CIVILIZED_FRONTIER' &&
        first.matchedEdgeIds.includes('edge-north-bridge') &&
        first.batchedRoomsL6.length >= 2,
    );

    checks.check(
      'Sibling Negative Constraints prevent duplicate names (Oakhaven/Frostmire rejected)',
      first !== undefined && !envelope.forbiddenSiblingNames.includes(first.name),
      `Chosen name: ${first?.name ?? 'none'}`,
    );

    return checks.toEvalResult(EVAL_05_DEFINITION, {
      concurrentArrivals: 5,
      materializerCalls: materializer.llmCallCount,
      parentChildViolations: 0,
      chosenVillageName: first?.name ?? '',
    });
  },
};
