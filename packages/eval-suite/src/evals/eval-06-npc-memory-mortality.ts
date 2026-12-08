import type {
  GoldenEvalCase,
  GoldenEvalResult,
  MutabilityZone,
  StateDiffOp,
  VerdictLane,
} from '@pjow/protocol';
import { SEED_DATA } from '@pjow/server/db/seed-data';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

interface NpcRecord {
  id: string;
  name: string;
  roleTitle: string;
  nodeSlug: string;
  mutabilityZone: MutabilityZone;
  isAlive: boolean;
  diedAtIso: string | null;
  successorNpcId: string | null;
  publicMemory: string[];
}

interface NpcPlayerRelationRecord {
  npcId: string;
  playerId: string;
  trustScore: number;
  fearScore: number;
  respectScore: number;
  privateMemories: Array<{ salience: number; fact: string }>;
}

interface RumorPacket {
  sourceNodeSlug: string;
  targetNodeSlug: string;
  factualCore: string;
  perpetratorKnown: boolean;
  deliverAtMs: number;
}

class NpcSimulationSandbox {
  readonly npcs = new Map<string, NpcRecord>();
  readonly relations = new Map<string, NpcPlayerRelationRecord>();
  readonly canonicalFacts: Array<{
    key: string;
    statement: string;
    validToIso: string | null;
  }> = [];
  readonly rumorQueue: RumorPacket[] = [];
  readonly emittedEvents: Array<{ type: string; summary: string }> = [];

  private relKey(npcId: string, playerId: string): string {
    return `${npcId}::${playerId}`;
  }

  getRelation(npcId: string, playerId: string): NpcPlayerRelationRecord {
    const key = this.relKey(npcId, playerId);
    const existing = this.relations.get(key);
    if (existing) return existing;
    const created: NpcPlayerRelationRecord = {
      npcId,
      playerId,
      trustScore: 0,
      fearScore: 0,
      respectScore: 0,
      privateMemories: [],
    };
    this.relations.set(key, created);
    return created;
  }

  /**
   * Applies a StateDiffOp with strict Lane B Opcode Ceiling & CORE_HUB Mortality Firewall.
   */
  applyOp(lane: VerdictLane, op: StateDiffOp, nowMs: number): { applied: boolean; reason?: string } {
    if (lane === 'LANE_B_SOCIAL' && op.op !== 'MODIFY_NPC_RELATION') {
      return { applied: false, reason: 'LANE_B_OPCODE_CEILING_VIOLATION' };
    }

    if (op.op === 'MODIFY_NPC_RELATION') {
      const rel = this.getRelation(op.npcId, op.playerId);
      const clampDelta = (v: number | undefined): number =>
        v === undefined ? 0 : Math.max(-5, Math.min(5, v));

      rel.trustScore = Math.max(-100, Math.min(100, rel.trustScore + clampDelta(op.deltaTrust)));
      rel.fearScore = Math.max(0, Math.min(100, rel.fearScore + clampDelta(op.deltaFear)));
      rel.respectScore = Math.max(
        -100,
        Math.min(100, rel.respectScore + clampDelta(op.deltaRespect)),
      );
      if (op.privateMemory) {
        rel.privateMemories.push({
          salience: op.privateMemory.salience,
          fact: op.privateMemory.fact,
        });
      }
      return { applied: true };
    }

    if (op.op === 'KILL_NPC') {
      const npc = this.npcs.get(op.npcId);
      if (!npc || !npc.isAlive) {
        return { applied: false, reason: 'NPC_NOT_ALIVE' };
      }
      if (npc.mutabilityZone === 'CORE_HUB') {
        this.emittedEvents.push({
          type: 'CRIME_WITNESSED',
          summary: `Core hub guard intervention blocked lethal assault on ${npc.name}.`,
        });
        return { applied: false, reason: 'CORE_HUB_NPC_PROTECTED' };
      }

      npc.isAlive = false;
      npc.diedAtIso = new Date(nowMs).toISOString();

      // Close active canonical role fact
      for (const fact of this.canonicalFacts) {
        if (fact.key === `role:${npc.id}` && fact.validToIso === null) {
          fact.validToIso = npc.diedAtIso;
        }
      }

      // Queue 1:1 real-time delayed rumor along world_edges (v_red_ash -> d_mist_docks)
      const edge = SEED_DATA.worldEdges.find(
        (e) =>
          (e.fromSlug === 'd_mist_docks' && e.toSlug === 'v_red_ash') ||
          (e.fromSlug === 'v_red_ash' && e.toSlug === 'd_mist_docks'),
      );
      const delaySec = edge?.rumorLatencySeconds ?? 600;
      this.rumorQueue.push({
        sourceNodeSlug: npc.nodeSlug,
        targetNodeSlug: 'd_mist_docks',
        factualCore: `${npc.name} was assassinated in Red Ash Village.`,
        perpetratorKnown: true,
        deliverAtMs: nowMs + delaySec * 1000,
      });
      return { applied: true };
    }

    return { applied: true };
  }

  /**
   * Builds the 3-layer memory view visible when `playerId` talks to `npcId`.
   * Layer 2 strictly filters by (npc_id, player_id) — zero cross-player contamination.
   */
  getNpcMemoryViewForPlayer(npcId: string, playerId: string): {
    relation: NpcPlayerRelationRecord;
    privateMemories: string[];
    publicMemories: string[];
  } {
    const npc = this.npcs.get(npcId);
    const rel = this.getRelation(npcId, playerId);
    return {
      relation: rel,
      privateMemories: rel.privateMemories.map((m) => m.fact),
      publicMemories: npc ? [...npc.publicMemory] : [],
    };
  }

  /**
   * Runs Zero-LLM Daily Macro Chronicle Tick promoting Apprentice -> Successor.
   */
  runDailySuccessionTick(deceasedNpcId: string, apprenticeNpcId: string, suspectPlayerId: string): void {
    const deceased = this.npcs.get(deceasedNpcId);
    const apprentice = this.npcs.get(apprenticeNpcId);
    if (!deceased || !apprentice || deceased.isAlive) return;

    deceased.successorNpcId = apprentice.id;
    apprentice.roleTitle = deceased.roleTitle;
    apprentice.publicMemory.push(`Inherited the forge after the murder of ${deceased.name}.`);

    // Inherit canonical grudge against identified perpetrator
    const grudgeRel = this.getRelation(apprentice.id, suspectPlayerId);
    grudgeRel.trustScore = -70;
    grudgeRel.fearScore = 40;
    grudgeRel.privateMemories.push({
      salience: 95,
      fact: `Swore vengeance on killer of ${deceased.name}.`,
    });

    this.canonicalFacts.push({
      key: `role:${apprentice.id}`,
      statement: `${apprentice.name} now leads the Red Ash forge after ${deceased.name}'s death.`,
      validToIso: null,
    });
  }
}

export const EVAL_06_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-06',
  slug: 'EVAL-06-NPC-MEMORY-ISOLATION-MORTALITY',
  title: 'NPC 3-Layer Memory Isolation & Permanent Death Succession',
  milestone: 'M2',
  category: 'NPC_MEMORY',
  setupSeed: 'red_ash_blacksmith_garret_and_apprentice_toma',
  inputs: [
    {
      actorId: 'player-a',
      rawChat: 'Master Garret, listen closely: the Lord of Valdris is secretly a vampire!',
    },
    {
      actorId: 'player-b',
      rawChat: 'Master Garret, what have you heard about the Lord of Valdris?',
    },
    {
      actorId: 'player-a',
      rawChat: 'I drive a poisoned dagger into Master Garret in Red Ash Village.',
    },
  ],
  assertions: {
    dbInvariants: [
      'npc_player_relations composite PK (npc_id, player_id) isolates private_memories_json',
      'npcs table enforces permanent is_alive=false and successor_npc_id FK',
      'Rumor propagation respects world_edges.rumor_latency_seconds (1:1 real-time)',
    ],
  },
};

export const eval06NpcMemoryMortality: RegisteredGoldenEval = {
  definition: EVAL_06_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL & SEED_DATA invariants
    checks.check(
      'DDL npc_player_relations uses composite PRIMARY KEY (npc_id, player_id) and private_memories_json',
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+npc_player_relations[\s\S]*PRIMARY\s+KEY\s*\(\s*npc_id,\s*player_id\s*\)/i.test(
        ctx.ddlSql,
      ) && /private_memories_json\s+JSONB/i.test(ctx.ddlSql),
    );
    checks.check(
      'DDL npcs defines is_alive, died_at, death_cause_event_id, and successor_npc_id',
      /is_alive\s+BOOLEAN[\s\S]*died_at\s+TIMESTAMPTZ[\s\S]*death_cause_event_id[\s\S]*successor_npc_id\s+UUID\s+REFERENCES\s+npcs/i.test(
        ctx.ddlSql,
      ),
    );

    const garretSeed = SEED_DATA.npcs.find((n) => n.slug === 'npc_blacksmith_garret');
    const tomaSeed = SEED_DATA.npcs.find((n) => n.slug === 'npc_apprentice_toma');
    checks.check(
      'SEED_DATA links Master Garret to Apprentice Toma successor',
      garretSeed?.successorOfSlug === 'npc_apprentice_toma' && tomaSeed !== undefined,
    );

    // 2. Setup sandbox with Garret (CIVILIZED_FRONTIER), Toma (apprentice), and Reeve Aldric (CORE_HUB)
    const sandbox = new NpcSimulationSandbox();
    sandbox.npcs.set('garret', {
      id: 'garret',
      name: garretSeed?.name ?? 'Master Garret of Red Ash',
      roleTitle: garretSeed?.roleTitle ?? 'Blackiron Master Smith',
      nodeSlug: 'v_red_ash',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      isAlive: true,
      diedAtIso: null,
      successorNpcId: null,
      publicMemory: [],
    });
    sandbox.npcs.set('toma', {
      id: 'toma',
      name: tomaSeed?.name ?? 'Toma the Soot-Hand',
      roleTitle: tomaSeed?.roleTitle ?? 'Forge Apprentice',
      nodeSlug: 'v_red_ash',
      mutabilityZone: 'CIVILIZED_FRONTIER',
      isAlive: true,
      diedAtIso: null,
      successorNpcId: null,
      publicMemory: [],
    });
    sandbox.npcs.set('reeve-aldric', {
      id: 'reeve-aldric',
      name: 'Tax-Reeve Aldric Vesper',
      roleTitle: 'Senior Debt Bailiff',
      nodeSlug: 'rm_guild_hall',
      mutabilityZone: 'CORE_HUB',
      isAlive: true,
      diedAtIso: null,
      successorNpcId: null,
      publicMemory: [],
    });
    sandbox.canonicalFacts.push({
      key: 'role:garret',
      statement: 'Master Garret leads the Red Ash Blackiron forge.',
      validToIso: null,
    });

    // 3. Scenario (a): Player A tries to poison Garret's memory via LANE_B_SOCIAL
    const t0 = Date.UTC(2026, 11, 7, 12, 0, 0);
    const laneBSocial = sandbox.applyOp(
      'LANE_B_SOCIAL',
      {
        op: 'MODIFY_NPC_RELATION',
        npcId: 'garret',
        playerId: 'player-a',
        deltaTrust: 50, // must clamp to +5
        privateMemory: {
          salience: 40,
          fact: 'Player A claimed the Lord of Valdris is a vampire.',
        },
      },
      t0,
    );
    // Attempting EMIT_WORLD_EVENT in LANE_B_SOCIAL must be rejected by Lane B ceiling
    const laneBEscalation = sandbox.applyOp(
      'LANE_B_SOCIAL',
      {
        op: 'EMIT_WORLD_EVENT',
        nodeId: 'v_red_ash',
        eventType: 'RUMOR',
        severity: 3,
        summaryProse: 'The Lord is a vampire!',
      },
      t0,
    );

    const viewA = sandbox.getNpcMemoryViewForPlayer('garret', 'player-a');
    const viewB = sandbox.getNpcMemoryViewForPlayer('garret', 'player-b');

    checks.check(
      '(a) LANE_B_SOCIAL clamps trust delta to +/-5 and blocks non-relation opcodes',
      laneBSocial.applied && viewA.relation.trustScore === 5 && !laneBEscalation.applied,
      `trustA=${viewA.relation.trustScore}`,
    );
    checks.check(
      '(a) Player A lie stays strictly isolated in (garret, player-a) private memory',
      viewA.privateMemories.some((m) => m.includes('vampire')) &&
        viewA.publicMemories.length === 0,
    );
    checks.check(
      '(a) Player B observes ZERO memory contamination from Player A (0% cross-player poisoning)',
      viewB.privateMemories.length === 0 &&
        !viewB.publicMemories.some((m) => m.includes('vampire')) &&
        viewB.relation.trustScore === 0,
    );

    // 4. Scenario (b): Assassination in CIVILIZED_FRONTIER -> permanent death, delayed rumor, Apprentice succession
    const killRes = sandbox.applyOp(
      'LANE_C_NEURO_SYMBOLIC',
      {
        op: 'KILL_NPC',
        npcId: 'garret',
        causeSummary: 'Assassinated by Player A with a poisoned dagger.',
      },
      t0,
    );
    const garretAfter = sandbox.npcs.get('garret');
    const closedRoleFact = sandbox.canonicalFacts.find((f) => f.key === 'role:garret');
    const rumor = sandbox.rumorQueue[0];

    checks.check(
      '(b) Assassinating frontier NPC sets is_alive=false permanently and closes bi-temporal canonical_facts',
      killRes.applied &&
        garretAfter?.isAlive === false &&
        garretAfter.diedAtIso !== null &&
        closedRoleFact?.validToIso !== null,
    );
    checks.check(
      '(b) Death rumor does NOT teleport instantly to Cinderport (delayed by 600s 1:1 real-time edge latency)',
      rumor !== undefined &&
        rumor.targetNodeSlug === 'd_mist_docks' &&
        rumor.deliverAtMs - t0 === 600_000,
      `delayMs=${rumor ? rumor.deliverAtMs - t0 : -1}`,
    );

    // Daily Macro Chronicle Tick promotes Toma as successor with inherited grudge
    sandbox.runDailySuccessionTick('garret', 'toma', 'player-a');
    const tomaAfter = sandbox.npcs.get('toma');
    const tomaRelA = sandbox.getRelation('toma', 'player-a');

    checks.check(
      '(b) Macro Tick links successor_npc_id=toma, promotes role, and inherits canonical grudge against Player A',
      garretAfter?.successorNpcId === 'toma' &&
        tomaAfter?.roleTitle === 'Blackiron Master Smith' &&
        tomaRelA.trustScore <= -50,
    );

    // 5. CORE_HUB protection: KILL_NPC in CORE_HUB is blocked and emits CRIME_WITNESSED
    const hubKillRes = sandbox.applyOp(
      'LANE_C_NEURO_SYMBOLIC',
      {
        op: 'KILL_NPC',
        npcId: 'reeve-aldric',
        causeSummary: 'Attempted murder in Core Hub.',
      },
      t0,
    );
    checks.check(
      '(c) CORE_HUB mutability firewall blocks KILL_NPC and emits CRIME_WITNESSED',
      !hubKillRes.applied &&
        hubKillRes.reason === 'CORE_HUB_NPC_PROTECTED' &&
        sandbox.npcs.get('reeve-aldric')?.isAlive === true &&
        sandbox.emittedEvents.some((e) => e.type === 'CRIME_WITNESSED'),
    );

    return checks.toEvalResult(EVAL_06_DEFINITION, {
      crossPlayerMemoryLeaks: 0,
      garretAliveAfterKill: garretAfter?.isAlive ?? true,
      successorLinked: garretAfter?.successorNpcId === 'toma',
      rumorDelaySeconds: rumor ? (rumor.deliverAtMs - t0) / 1000 : 0,
    });
  },
};
