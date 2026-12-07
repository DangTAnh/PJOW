import { z } from 'zod';
import {
  CanonicalFactSchema,
  LANE_B_RELATION_DELTA_CLAMP,
  NpcPlayerRelationSchema,
  NpcRecordSchema,
  WorldEventSchema,
  type CanonicalFact,
  type ClockPort,
  type LlmClient,
  type LockManager,
  type NpcPlayerRelation,
  type NpcRecord,
  type NpcRepository,
  type PrivateEpisodicMemory,
  type VerdictLane,
  type WorldRepository,
} from '@pjow/shared-contracts';
import { deterministicSeedHash } from '../lod/ltree.js';

export const NpcPersonaSchema = z.object({
  speechRegister: z.string().min(1),
  traitVector: z.object({
    courage: z.number().min(-1).max(1),
    greed: z.number().min(-1).max(1),
    loyalty: z.number().min(-1).max(1),
    paranoia: z.number().min(-1).max(1),
    cruelty: z.number().min(-1).max(1),
  }),
  coreGoals: z.array(z.string().min(1)).min(1).max(3),
  hiddenSecrets: z
    .array(
      z.object({
        secretId: z.string().min(1),
        content: z.string().min(1),
        revealTrustThreshold: z.number().int().min(-100).max(100),
      }),
    )
    .default([]),
  knowledgeScopeNodeIds: z.array(z.string().min(1)).default([]),
  capabilityCeiling: z.object({
    combatTier: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    maxWealthCopper: z.number().int().min(0),
    permittedItemTags: z.array(z.string().min(1)).default([]),
  }),
  scheduleTemplate: z
    .array(
      z.object({
        hourStart: z.number().int().min(0).max(23),
        hourEnd: z.number().int().min(0).max(24),
        nodeId: z.string().min(1),
        activityTag: z.string().min(1),
      }),
    )
    .default([]),
});
export type NpcPersona = z.infer<typeof NpcPersonaSchema>;

export interface IsolatedNpcPlayerContext {
  npc: NpcRecord;
  relation: NpcPlayerRelation;
  /** Strictly scoped to `(npcId, playerId)` — NEVER contains another player's interactions. */
  retrievedPrivateMemories: PrivateEpisodicMemory[];
  /** Strictly validated public world facts scoped to `knowledgeScopeNodeIds`. */
  publicWorldFacts: CanonicalFact[];
  /** Secrets unlocked only if trustScore >= revealTrustThreshold or fearScore >= 75. */
  unlockableSecretIds: string[];
}

export interface NpcSuccessionResult {
  deadNpc: NpcRecord;
  successorNpc: NpcRecord;
  promotedExistingApprentice: boolean;
}

export interface NpcEngineDeps {
  npcRepo: NpcRepository;
  worldRepo: WorldRepository;
  llmClient: LlmClient;
  lockManager: LockManager;
  clock: ClockPort;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function lexicalOverlapScore(query: string, text: string): number {
  const qWords = new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );
  if (qWords.size === 0) return 0.5;
  const tWords = new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );
  let hits = 0;
  for (const w of qWords) {
    if (tWords.has(w)) hits += 1;
  }
  return hits / qWords.size;
}

export class NpcSimulationEngine {
  private readonly deps: NpcEngineDeps;
  private readonly maxPrivateMemories = 8;
  private readonly minSalienceToPersist = 3;

  constructor(deps: NpcEngineDeps) {
    this.deps = deps;
  }

  /**
   * 3-Tier Lazy NPC Materialization (`CROWD | STUB -> ACTOR`) on first direct interaction.
   * Uses single-flight lock `materialize:npc:{npcId}` and enforces deterministic capability ceilings.
   */
  async materializeNpcOnInteraction(
    npcId: string,
    options?: { roleCombatCap?: 0 | 1 | 2 | 3 | 4; roleWealthCapCopper?: number },
  ): Promise<{ npc: NpcRecord; wasNewlyMaterialized: boolean }> {
    const preCheck = await this.deps.npcRepo.getById(npcId);
    if (!preCheck) {
      throw new Error(`NPC "${npcId}" not found`);
    }
    if (preCheck.npcLod === 'ACTOR') {
      return { npc: preCheck, wasNewlyMaterialized: false };
    }

    return this.deps.lockManager.withLock(`materialize:npc:${npcId}`, 15_000, async () => {
      const current = await this.deps.npcRepo.getById(npcId);
      if (!current) {
        throw new Error(`NPC "${npcId}" vanished during lock`);
      }
      if (current.npcLod === 'ACTOR') {
        return { npc: current, wasNewlyMaterialized: false };
      }

      const homeNode = await this.deps.worldRepo.getNodeById(current.homeNodeId);
      const combatCap = options?.roleCombatCap ?? 1;
      const wealthCap = options?.roleWealthCapCopper ?? 2500;

      const response = await this.deps.llmClient.completeJson(
        {
          tier: 'FAST_WORKHORSE',
          purpose: 'MATERIALIZE_NPC_ACTOR',
          systemSegments: [
            {
              cacheKey: 'npc_materializer_v1',
              ttl: '1h',
              content:
                'Expand a Tier-1 Dark Fantasy NPC stub into a grounded Tier-2 ACTOR persona JSON. Keep goals pragmatic, gritty, and strictly bound to local knowledge and capability ceilings.',
            },
          ],
          userPayload: JSON.stringify({
            npcId: current.id,
            name: current.name,
            roleTitle: current.roleTitle,
            factionId: current.factionId,
            stubPersona: current.personaJson,
            homeLocationName: homeNode?.name ?? current.homeNodeId,
            hardCeilings: { combatTierMax: combatCap, maxWealthCopper: wealthCap },
          }),
          temperature: 0.7,
          thinkingBudget: 0,
        },
        NpcPersonaSchema,
      );

      // Enforce hard deterministic ceilings so LLM can never give a barkeep god-tier gear
      const parsedPersona = NpcPersonaSchema.parse(response.data);
      const existingScope = Array.isArray(current.personaJson.knowledgeScopeNodeIds)
        ? current.personaJson.knowledgeScopeNodeIds.filter((s): s is string => typeof s === 'string')
        : [];
      const mergedScope = Array.from(
        new Set([
          current.homeNodeId,
          ...(homeNode?.parentId ? [homeNode.parentId] : []),
          ...existingScope,
          ...parsedPersona.knowledgeScopeNodeIds,
        ]),
      );

      const enforcedPersona: NpcPersona = {
        ...parsedPersona,
        knowledgeScopeNodeIds: mergedScope,
        capabilityCeiling: {
          ...parsedPersona.capabilityCeiling,
          combatTier: Math.min(parsedPersona.capabilityCeiling.combatTier, combatCap) as
            | 0
            | 1
            | 2
            | 3
            | 4,
          maxWealthCopper: Math.min(parsedPersona.capabilityCeiling.maxWealthCopper, wealthCap),
        },
      };

      const nowIso = this.deps.clock.now().toISOString();
      const promoted = NpcRecordSchema.parse({
        ...current,
        npcLod: 'ACTOR',
        personaJson: {
          ...current.personaJson,
          ...enforcedPersona,
        },
        version: current.version + 1,
        updatedAt: nowIso,
      });

      await this.deps.npcRepo.upsertNpc(promoted);
      return { npc: promoted, wasNewlyMaterialized: true };
    });
  }

  /**
   * Promotes an unnamed Tier-0 CROWD member into a tracked STUB (and optionally ACTOR).
   */
  async promoteCrowdMember(params: {
    nodeId: string;
    name: string;
    roleTitle: string;
    factionId?: string | null;
    stubTags?: string[];
  }): Promise<NpcRecord> {
    const nowIso = this.deps.clock.now().toISOString();
    const id = `npc_crowd_${deterministicSeedHash(`${params.nodeId}:${params.name}:${nowIso}`) >>> 0}`;
    const npc = NpcRecordSchema.parse({
      id,
      homeNodeId: params.nodeId,
      currentNodeId: params.nodeId,
      factionId: params.factionId ?? null,
      npcLod: 'STUB',
      name: params.name,
      roleTitle: params.roleTitle,
      personaJson: {
        stubTags: params.stubTags ?? ['promoted_from_crowd', 'cautious'],
        knowledgeScopeNodeIds: [params.nodeId],
      },
      capabilitiesJson: [],
      publicMemoryJson: [],
      isAlive: true,
      diedAt: null,
      deathCauseEventId: null,
      successorNpcId: null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    return this.deps.npcRepo.upsertNpc(npc);
  }

  /**
   * Pure 0-LLM deterministic schedule resolver for 1:1 real-time NPC location.
   */
  resolveNpcScheduledLocation(npc: NpcRecord, hourUtc: number): string {
    const schedule = npc.personaJson.scheduleTemplate;
    if (!Array.isArray(schedule)) return npc.homeNodeId;
    const h = ((Math.floor(hourUtc) % 24) + 24) % 24;
    for (const slot of schedule) {
      if (
        typeof slot === 'object' &&
        slot !== null &&
        typeof (slot as Record<string, unknown>).hourStart === 'number' &&
        typeof (slot as Record<string, unknown>).hourEnd === 'number' &&
        typeof (slot as Record<string, unknown>).nodeId === 'string'
      ) {
        const start = (slot as { hourStart: number }).hourStart;
        const end = (slot as { hourEnd: number }).hourEnd;
        const nodeId = (slot as { nodeId: string }).nodeId;
        const inRange = start <= end ? h >= start && h < end : h >= start || h < end;
        if (inRange) return nodeId;
      }
    }
    return npc.homeNodeId;
  }

  /**
   * 3-Layer Memory Isolation: updates ONLY `(npcId, playerId)` relation & private episodic memories.
   * NEVER writes to `npcs.publicMemoryJson` or any other player's relation row (prevents EVAL-06 poisoning).
   */
  async recordPlayerInteraction(params: {
    npcId: string;
    playerId: string;
    lane: VerdictLane;
    trustDelta?: number;
    fearDelta?: number;
    respectDelta?: number;
    memorySummary?: string;
    salience?: number;
  }): Promise<NpcPlayerRelation> {
    const npc = await this.deps.npcRepo.getById(params.npcId);
    if (!npc) throw new Error(`NPC "${params.npcId}" not found`);

    const nowIso = this.deps.clock.now().toISOString();
    const existing =
      (await this.deps.npcRepo.getRelation(params.npcId, params.playerId)) ??
      NpcPlayerRelationSchema.parse({
        npcId: params.npcId,
        playerId: params.playerId,
        trustScore: 0,
        fearScore: 0,
        respectScore: 0,
        privateMemoriesJson: [],
        lastInteractionAt: nowIso,
      });

    const clampDelta = (delta: number | undefined): number => {
      const raw = delta ?? 0;
      if (params.lane === 'LANE_B_SOCIAL') {
        return clampInt(raw, -LANE_B_RELATION_DELTA_CLAMP, LANE_B_RELATION_DELTA_CLAMP);
      }
      return clampInt(raw, -100, 100);
    };

    const nextTrust = clampInt(existing.trustScore + clampDelta(params.trustDelta), -100, 100);
    const nextFear = clampInt(existing.fearScore + clampDelta(params.fearDelta), 0, 100);
    const nextRespect = clampInt(
      existing.respectScore + clampDelta(params.respectDelta),
      -100,
      100,
    );

    const memories: PrivateEpisodicMemory[] = [...existing.privateMemoriesJson];
    const salience = params.salience ?? 5;

    if (params.memorySummary && params.memorySummary.trim().length > 0 && salience >= this.minSalienceToPersist) {
      memories.push({
        ts: nowIso,
        salience: clampInt(salience, 1, 10),
        summary: params.memorySummary.trim().slice(0, 240),
      });

      // Salience-capped compaction: keep highest-salience + most recent up to maxPrivateMemories
      if (memories.length > this.maxPrivateMemories) {
        memories.sort((a, b) => {
          if (b.salience !== a.salience) return b.salience - a.salience;
          return new Date(b.ts).getTime() - new Date(a.ts).getTime();
        });
        memories.length = this.maxPrivateMemories;
      }
    }

    const updated = NpcPlayerRelationSchema.parse({
      npcId: params.npcId,
      playerId: params.playerId,
      trustScore: nextTrust,
      fearScore: nextFear,
      respectScore: nextRespect,
      privateMemoriesJson: memories,
      lastInteractionAt: nowIso,
    });

    return this.deps.npcRepo.upsertRelation(updated);
  }

  /**
   * Retrieves strictly isolated NPC context for `playerId`:
   * - Layer 1: `(npcId, playerId)` numeric relation (trustScore, fearScore, respectScore)
   * - Layer 2: Top-4 weighted private episodic memories (`0.25*recency + 0.35*importance + 0.40*relevance`)
   * - Layer 3: Validated active public `canonical_facts` scoped ONLY to `npc.knowledgeScopeNodeIds`
   */
  async getIsolatedNpcContextForPlayer(params: {
    npcId: string;
    playerId: string;
    queryText?: string;
    topKMemories?: number;
  }): Promise<IsolatedNpcPlayerContext> {
    const npc = await this.deps.npcRepo.getById(params.npcId);
    if (!npc) throw new Error(`NPC "${params.npcId}" not found`);

    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const relation =
      (await this.deps.npcRepo.getRelation(params.npcId, params.playerId)) ??
      NpcPlayerRelationSchema.parse({
        npcId: params.npcId,
        playerId: params.playerId,
        trustScore: 0,
        fearScore: 0,
        respectScore: 0,
        privateMemoriesJson: [],
        lastInteractionAt: nowIso,
      });

    const query = params.queryText ?? '';
    const topK = params.topKMemories ?? 4;
    const scored = relation.privateMemoriesJson.map((mem) => {
      const ageHours = Math.max(0, (nowMs - new Date(mem.ts).getTime()) / 3_600_000);
      const recency = Math.exp(-ageHours / 72);
      const importance = mem.salience / 10;
      const relevance = lexicalOverlapScore(query, mem.summary);
      return {
        mem,
        score: 0.25 * recency + 0.35 * importance + 0.4 * relevance,
      };
    });
    scored.sort((a, b) => b.score - a.score);
    const retrievedPrivateMemories = scored.slice(0, topK).map((s) => s.mem);

    // Layer 3: Public canonical facts scoped strictly to NPC's knowledge scope
    const scopeIds = Array.isArray(npc.personaJson.knowledgeScopeNodeIds)
      ? npc.personaJson.knowledgeScopeNodeIds.filter((s): s is string => typeof s === 'string')
      : [npc.homeNodeId];
    const publicWorldFacts: CanonicalFact[] = [];
    for (const scopeId of Array.from(new Set(scopeIds))) {
      const facts = await this.deps.worldRepo.listCanonicalFacts(scopeId, true);
      publicWorldFacts.push(...facts);
    }

    // Secrets unlocked only when trustScore or fearScore satisfies threshold
    const unlockableSecretIds: string[] = [];
    const secrets = npc.personaJson.hiddenSecrets;
    if (Array.isArray(secrets)) {
      for (const sec of secrets) {
        if (
          typeof sec === 'object' &&
          sec !== null &&
          typeof (sec as Record<string, unknown>).secretId === 'string' &&
          typeof (sec as Record<string, unknown>).revealTrustThreshold === 'number'
        ) {
          const s = sec as { secretId: string; revealTrustThreshold: number };
          if (relation.trustScore >= s.revealTrustThreshold || relation.fearScore >= 75) {
            unlockableSecretIds.push(s.secretId);
          }
        }
      }
    }

    return {
      npc,
      relation,
      retrievedPrivateMemories,
      publicWorldFacts,
      unlockableSecretIds,
    };
  }

  /**
   * Permanent NPC Death (D5): sets `is_alive = false`, records canonical death event & invalidates role facts.
   */
  async killNpc(params: {
    npcId: string;
    killerEntityId?: string;
    causeSummary: string;
    witnessIds?: string[];
  }): Promise<NpcRecord> {
    const npc = await this.deps.npcRepo.getById(params.npcId);
    if (!npc) throw new Error(`NPC "${params.npcId}" not found`);
    if (!npc.isAlive) return npc;

    const nowIso = this.deps.clock.now().toISOString();
    const eventId = `evt_npc_death_${deterministicSeedHash(`${npc.id}:${nowIso}`) >>> 0}`;

    await this.deps.worldRepo.appendWorldEvent(
      WorldEventSchema.parse({
        id: eventId,
        nodeId: npc.currentNodeId,
        eventType: 'NPC_KILLED',
        severity: 3,
        actorIds: params.killerEntityId ? [params.killerEntityId] : [],
        witnessIds: params.witnessIds ?? [],
        summaryProse: `${npc.name} (${npc.roleTitle}) was slain: ${params.causeSummary}`,
        payloadJson: {
          npcId: npc.id,
          roleTitle: npc.roleTitle,
          factionId: npc.factionId,
          killerEntityId: params.killerEntityId ?? null,
        },
        propagatedUpToLevel: 'L3',
        occurredAt: nowIso,
      }),
    );

    const dead = await this.deps.npcRepo.markDead(npc.id, nowIso, eventId);
    if (!dead) throw new Error(`Failed to mark NPC "${npc.id}" dead`);

    await this.deps.worldRepo.appendCanonicalFact(
      CanonicalFactSchema.parse({
        id: `fact_dead_${npc.id}`,
        scopeNodeId: npc.homeNodeId,
        factKey: `npc_status:${npc.id}`,
        factStatement: `${npc.name}, formerly ${npc.roleTitle}, is dead; their post stands vacant.`,
        salience: 80,
        isPublicKnowledge: true,
        sourceEventId: eventId,
        validFrom: nowIso,
        validTo: null,
        createdAt: nowIso,
      }),
    );

    return dead;
  }

  /**
   * Apprentice / Heir Succession Pipeline (D5, EVAL-06):
   * Promotes an existing apprentice STUB in the same node/faction, or deterministically spawns an heir,
   * linking `deadNpc.successorNpcId = successor.id` and inheriting role, faction, and killer grudge.
   */
  async executeSuccession(params: {
    deadNpcId: string;
    knownKillerPlayerId?: string | null;
  }): Promise<NpcSuccessionResult> {
    const deadNpc = await this.deps.npcRepo.getById(params.deadNpcId);
    if (!deadNpc) throw new Error(`NPC "${params.deadNpcId}" not found`);
    if (deadNpc.isAlive) {
      throw new Error(`Cannot execute succession for living NPC "${params.deadNpcId}"`);
    }
    if (deadNpc.successorNpcId) {
      const existingSuccessor = await this.deps.npcRepo.getById(deadNpc.successorNpcId);
      if (existingSuccessor) {
        return {
          deadNpc,
          successorNpc: existingSuccessor,
          promotedExistingApprentice: true,
        };
      }
    }

    const nowIso = this.deps.clock.now().toISOString();
    const localAlive = await this.deps.npcRepo.listByNode(deadNpc.homeNodeId, true);
    const apprentice = localAlive.find(
      (candidate) =>
        candidate.id !== deadNpc.id &&
        candidate.personaJson.apprenticeOfNpcId === deadNpc.id,
    );

    let successorNpc: NpcRecord;
    let promotedExistingApprentice = false;

    if (apprentice) {
      promotedExistingApprentice = true;
      successorNpc = NpcRecordSchema.parse({
        ...apprentice,
        roleTitle: deadNpc.roleTitle,
        factionId: deadNpc.factionId ?? apprentice.factionId,
        personaJson: {
          ...apprentice.personaJson,
          inheritedFromNpcId: deadNpc.id,
          successionNote: `Assumed the post of ${deadNpc.roleTitle} after ${deadNpc.name}'s violent death.`,
        },
        version: apprentice.version + 1,
        updatedAt: nowIso,
      });
    } else {
      const heirId = `npc_heir_${deterministicSeedHash(`${deadNpc.id}:heir:${nowIso}`) >>> 0}`;
      successorNpc = NpcRecordSchema.parse({
        id: heirId,
        homeNodeId: deadNpc.homeNodeId,
        currentNodeId: deadNpc.homeNodeId,
        factionId: deadNpc.factionId,
        npcLod: 'STUB',
        name: `Heir of ${deadNpc.name}`,
        roleTitle: deadNpc.roleTitle,
        personaJson: {
          stubTags: ['successor', 'wary', 'grieving'],
          inheritedFromNpcId: deadNpc.id,
          knowledgeScopeNodeIds: [deadNpc.homeNodeId],
        },
        capabilitiesJson: [...deadNpc.capabilitiesJson],
        publicMemoryJson: [],
        isAlive: true,
        diedAt: null,
        deathCauseEventId: null,
        successorNpcId: null,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    await this.deps.npcRepo.upsertNpc(successorNpc);

    const linkedDeadNpc = NpcRecordSchema.parse({
      ...deadNpc,
      successorNpcId: successorNpc.id,
      version: deadNpc.version + 1,
      updatedAt: nowIso,
    });
    await this.deps.npcRepo.upsertNpc(linkedDeadNpc);

    // Close vacancy fact and record new succession fact
    const activeFacts = await this.deps.worldRepo.listCanonicalFacts(deadNpc.homeNodeId, true);
    for (const fact of activeFacts) {
      if (fact.factKey === `npc_status:${deadNpc.id}`) {
        await this.deps.worldRepo.closeCanonicalFact(fact.id, nowIso);
      }
    }
    await this.deps.worldRepo.appendCanonicalFact(
      CanonicalFactSchema.parse({
        id: `fact_succ_${successorNpc.id}`,
        scopeNodeId: deadNpc.homeNodeId,
        factKey: `npc_role:${deadNpc.roleTitle}`,
        factStatement: `${successorNpc.name} has taken up the post of ${deadNpc.roleTitle} following ${deadNpc.name}'s death.`,
        salience: 75,
        isPublicKnowledge: true,
        sourceEventId: deadNpc.deathCauseEventId,
        validFrom: nowIso,
        validTo: null,
        createdAt: nowIso,
      }),
    );

    // Seed inherited canonical grudge against witnessed killer (strictly isolated to killer's relation)
    if (params.knownKillerPlayerId) {
      await this.recordPlayerInteraction({
        npcId: successorNpc.id,
        playerId: params.knownKillerPlayerId,
        lane: 'LANE_C_NEURO_SYMBOLIC',
        trustDelta: -65,
        fearDelta: 35,
        respectDelta: -40,
        memorySummary: `Slaughtered my predecessor ${deadNpc.name}; I will never forget their face.`,
        salience: 10,
      });
    }

    return {
      deadNpc: linkedDeadNpc,
      successorNpc,
      promotedExistingApprentice,
    };
  }
}
