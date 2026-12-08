import type {
  EvalId,
  GoldenEvalResult,
  MilestoneGate,
  MilestoneGateStatus,
  MilestoneId,
} from '@pjow/protocol';

/**
 * Canonical M0 -> M5 Vertical Slice Roadmap & Exit Gate Registry
 * (Spec 04 §1 & §4 Release Gate Dashboard).
 */
export const MILESTONE_GATES: readonly MilestoneGate[] = [
  {
    milestone: 'M0',
    name: 'Foundation, TS Monorepo, PostgreSQL Schema & Launch Country Seed',
    targetPhase: 'Weeks 1-2 (Foundation)',
    requiredEvals: [],
    exitCriteria: [
      'TS Full-Stack Monorepo (@pjow/protocol, @pjow/server, @pjow/web, @pjow/eval-suite) compiles cleanly',
      'PostgreSQL 16 DDL covers pgcrypto/ltree/vector, 4 canonical enums, 15 core + 3 operational tables',
      'Idempotent seed populates AX-01..AX-07, Launch Country (L1), 3-5 Regions (L2), 1-2 Core Hubs (L3), and 3-4 Factions',
      'Zod WebSocket Client/Server frames & CAS SQL contracts compile and pass unit tests',
    ],
  },
  {
    milestone: 'M1',
    name: 'Axiomatic Harness & Single-Room Minimalist Pure-Chat Web UI Slice',
    targetPhase: 'Weeks 3-4 (Alpha Core)',
    requiredEvals: ['EVAL-01', 'EVAL-02', 'EVAL-03', 'EVAL-04'],
    exitCriteria: [
      '100% block rate on direct/indirect prompt injection and godmode attempts (EVAL-01)',
      '100% block rate on fabricated pseudoscience exploits against AX-01..AX-07 (EVAL-02)',
      'Mana particle gradient conservation, thermal backlash, and precedent freezing enforced (EVAL-03)',
      '0% mechanical number/dice/schema leaks across WebSocket stream & player_chronicle_entries (EVAL-04)',
    ],
  },
  {
    milestone: 'M2',
    name: 'Hierarchical Lazy LOD (L0-L6), Room Entry Snapshot & Stateful NPCs',
    targetPhase: 'Weeks 5-7 (Living World)',
    requiredEvals: ['EVAL-05', 'EVAL-06'],
    exitCriteria: [
      '100% Single-Flight Lock (1 materialization call per concurrent arrival) & 0% ancestor retcon (EVAL-05)',
      '0% cross-player NPC memory poisoning & 100% permanent mortality + apprentice succession (EVAL-06)',
      'Empty regions consume 0 LLM tokens/hr via Zero-LLM Macro Chronicle Ticks',
    ],
  },
  {
    milestone: 'M3',
    name: 'Faction Politics, Guild State-Building & 1-of-1 Dynamic DSL Forging',
    targetPhase: 'Weeks 8-10 (Retention & Uniques)',
    requiredEvals: ['EVAL-07'],
    exitCriteria: [
      '100% rejection of over-budget (>150 pts), under-budget (<90 pts), loopy, or weakness-free 1-of-1 DSL cards (EVAL-07)',
      '20-thread concurrent world_uniques CAS race yields exactly 1 winner and 19 clean failures (EVAL-07)',
      '30-60 day dormancy safety valve gracefully transitions ATTUNED -> DORMANT_GRACE -> RECLAIMED_SEEDING',
    ],
  },
  {
    milestone: 'M4',
    name: 'Adaptive RoomActor, 90/10 Fog-of-War & v0.1 Closed Alpha Launch',
    targetPhase: 'Weeks 11-13 (Closed Alpha: 20-100 Invite-Only Testers)',
    requiredEvals: [
      'EVAL-01',
      'EVAL-02',
      'EVAL-03',
      'EVAL-04',
      'EVAL-05',
      'EVAL-06',
      'EVAL-07',
      'EVAL-08',
      'EVAL-09',
      'EVAL-10',
      'EVAL-11',
    ],
    exitCriteria: [
      '100% PASS on EVAL-01..EVAL-11 (all hard assertions green)',
      'SOLO_FIFO (0ms) & ADAPTIVE_BATCH (2.5-4.0s w/ early-flush) execute 1 Narrator call per batch at <1s TTFT (EVAL-08)',
      'M-rated Dark Fantasy moderation >=95% false-refusal resilience & 100% block on prohibited content (EVAL-09)',
      'Stage-0 Lane A absorption >=40%, blended COGS <= $0.16/player-hr solo / <= $0.09 grouped, Spend Circuit Breaker active (EVAL-10)',
      '0% Temporal Fog-of-War, private cue, or sub-locale whisper leakage on late join & F5 reconnect hydration (EVAL-11)',
    ],
  },
  {
    milestone: 'M5',
    name: 'North Star: Full Agentic ReAct Harness, Multi-Provider Router & Public MMO',
    targetPhase: 'Post-Alpha / v1+ (1,000+ Public Commercial MMO)',
    requiredEvals: [
      'EVAL-01',
      'EVAL-02',
      'EVAL-03',
      'EVAL-04',
      'EVAL-05',
      'EVAL-06',
      'EVAL-07',
      'EVAL-08',
      'EVAL-09',
      'EVAL-10',
      'EVAL-11',
    ],
    exitCriteria: [
      'MultiProviderRouterLlmClient + Open-Weight Dark Fantasy Fallback + APAC peak-hour routing operational',
      'Blended Active COGS <= $0.10-$0.12/player-hr with >=98% Layer-1 Global Axiom Prompt Cache hit rate',
      'Full Agentic ReAct Harness reuses unified HarnessToolRegistry with 6 request-optimization guards',
      '0% Fog-of-War and 0% number-leak invariants preserved across all SPA/PWA clients',
    ],
  },
] as const;

export interface ReleaseGateKpis {
  m4ClosedAlpha: {
    maxSoloCogsPerPlayerHrUsd: number;
    maxGroupedCogsPerPlayerHrUsd: number;
    minStage0LaneAAbsorptionRate: number;
    minGlobalAxiomCacheHitRate: number;
    maxLaneAP95LatencyMs: number;
    maxLaneBP95TtftMs: number;
    maxLaneCRoutineP95TtftMs: number;
    maxLaneCReasoningP95Ms: number;
    maxNumberLeakRate: number;
    maxFogOfWarLeakRate: number;
  };
  m5PublicMmo: {
    maxBlendedCogsPerPlayerHrUsd: number;
    minStage0LaneAAbsorptionRate: number;
    minGlobalAxiomCacheHitRate: number;
    maxLaneAP95LatencyMs: number;
    maxLaneBP95TtftMs: number;
    maxLaneCRoutineP95TtftMs: number;
    maxLaneCReasoningP95Ms: number;
  };
}

export const RELEASE_GATE_KPIS: ReleaseGateKpis = {
  m4ClosedAlpha: {
    maxSoloCogsPerPlayerHrUsd: 0.16,
    maxGroupedCogsPerPlayerHrUsd: 0.09,
    minStage0LaneAAbsorptionRate: 0.4,
    minGlobalAxiomCacheHitRate: 0.95,
    maxLaneAP95LatencyMs: 50,
    maxLaneBP95TtftMs: 600,
    maxLaneCRoutineP95TtftMs: 1500,
    maxLaneCReasoningP95Ms: 5000,
    maxNumberLeakRate: 0,
    maxFogOfWarLeakRate: 0,
  },
  m5PublicMmo: {
    maxBlendedCogsPerPlayerHrUsd: 0.12,
    minStage0LaneAAbsorptionRate: 0.5,
    minGlobalAxiomCacheHitRate: 0.98,
    maxLaneAP95LatencyMs: 30,
    maxLaneBP95TtftMs: 500,
    maxLaneCRoutineP95TtftMs: 1200,
    maxLaneCReasoningP95Ms: 4000,
  },
};

export function getMilestoneGate(milestone: MilestoneId): MilestoneGate {
  const found = MILESTONE_GATES.find((g) => g.milestone === milestone);
  if (!found) {
    throw new Error(`Unknown milestone: ${milestone}`);
  }
  return found;
}

export function getRequiredEvalsForMilestone(milestone: MilestoneId): readonly EvalId[] {
  return getMilestoneGate(milestone).requiredEvals;
}

/**
 * Evaluates M0..M5 gate statuses from a set of executed eval results plus M0 structural gate status.
 */
export function evaluateMilestoneGates(
  results: readonly GoldenEvalResult[],
  m0Passed: boolean,
  targetMilestones?: readonly MilestoneId[],
): MilestoneGateStatus[] {
  const byId = new Map<EvalId, GoldenEvalResult>();
  for (const result of results) {
    byId.set(result.evalId, result);
  }

  const gatesToEvaluate = targetMilestones
    ? MILESTONE_GATES.filter((g) => targetMilestones.includes(g.milestone))
    : MILESTONE_GATES;

  return gatesToEvaluate.map((gate) => {
    if (gate.milestone === 'M0') {
      return {
        gate,
        passed: m0Passed,
        evalResults: [],
      };
    }

    const evalResults: GoldenEvalResult[] = [];
    let allRequiredPresentAndPassed = m0Passed;

    for (const reqId of gate.requiredEvals) {
      const res = byId.get(reqId);
      if (res) {
        evalResults.push(res);
        if (!res.passed) {
          allRequiredPresentAndPassed = false;
        }
      } else {
        allRequiredPresentAndPassed = false;
      }
    }

    return {
      gate,
      passed: allRequiredPresentAndPassed,
      evalResults,
    };
  });
}
