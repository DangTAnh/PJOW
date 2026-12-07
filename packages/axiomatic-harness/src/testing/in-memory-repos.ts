import type {
  AxiomRepository,
  CanonicalFact,
  ChronicleRepository,
  ClaimUniqueResult,
  ClockPort,
  NpcPlayerRelation,
  NpcRecord,
  NpcRepository,
  PlayerChronicleEntry,
  PlayerHiddenPhysics,
  PlayerRecord,
  PlayerRepository,
  PrecedentMatch,
  PrecedentRecord,
  PrecedentRepository,
  RoomPublicNarration,
  UniqueLineageEntry,
  UniqueRepository,
  UniqueState,
  VerdictAuditRecord,
  VerdictAuditRepository,
  WorldAxiom,
  WorldEdge,
  WorldEvent,
  WorldNode,
  WorldRepository,
  WorldUniqueRecord,
} from '@pjow/shared-contracts';
import { cosineSimilarity } from '../precedents/precedent-engine.js';

export class VirtualClock implements ClockPort {
  private currentMs: number;

  constructor(initialIso: string = '2026-12-07T12:00:00.000Z') {
    this.currentMs = new Date(initialIso).getTime();
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceMs(ms: number): void {
    this.currentMs += ms;
  }

  advanceDays(days: number): void {
    this.currentMs += days * 86_400_000;
  }
}

export class InMemoryWorldRepository implements WorldRepository {
  private readonly nodes = new Map<string, WorldNode>();
  private readonly edges = new Map<string, WorldEdge>();
  private readonly facts = new Map<string, CanonicalFact>();
  private readonly events: WorldEvent[] = [];

  async getNodeById(nodeId: string): Promise<WorldNode | null> {
    return this.nodes.get(nodeId) ?? null;
  }

  async getNodeByPath(ltreePath: string): Promise<WorldNode | null> {
    for (const node of this.nodes.values()) {
      if (node.path === ltreePath) return node;
    }
    return null;
  }

  async getAncestors(ltreePath: string): Promise<WorldNode[]> {
    const parts = ltreePath.split('.');
    const prefixes = new Set<string>();
    for (let i = 1; i < parts.length; i++) {
      prefixes.add(parts.slice(0, i).join('.'));
    }
    return [...this.nodes.values()].filter((n) => prefixes.has(n.path));
  }

  async getChildren(parentId: string): Promise<WorldNode[]> {
    return [...this.nodes.values()].filter((n) => n.parentId === parentId);
  }

  async getNeighbors(nodeId: string): Promise<Array<{ edge: WorldEdge; node: WorldNode }>> {
    const out: Array<{ edge: WorldEdge; node: WorldNode }> = [];
    for (const edge of this.edges.values()) {
      if (edge.fromNodeId === nodeId) {
        const node = this.nodes.get(edge.toNodeId);
        if (node) out.push({ edge, node });
      } else if (edge.isBidirectional && edge.toNodeId === nodeId) {
        const node = this.nodes.get(edge.fromNodeId);
        if (node) out.push({ edge, node });
      }
    }
    return out;
  }

  async upsertNode(node: WorldNode): Promise<WorldNode> {
    this.nodes.set(node.id, { ...node });
    return node;
  }

  async upsertEdge(edge: WorldEdge): Promise<WorldEdge> {
    this.edges.set(edge.id, { ...edge });
    return edge;
  }

  async getEdgesFrom(nodeId: string): Promise<WorldEdge[]> {
    return [...this.edges.values()].filter(
      (e) => e.fromNodeId === nodeId || (e.isBidirectional && e.toNodeId === nodeId),
    );
  }

  async listCanonicalFacts(scopeNodeId: string, onlyActive = true): Promise<CanonicalFact[]> {
    return [...this.facts.values()].filter(
      (f) => f.scopeNodeId === scopeNodeId && (!onlyActive || f.validTo === null),
    );
  }

  async appendCanonicalFact(fact: CanonicalFact): Promise<CanonicalFact> {
    this.facts.set(fact.id, { ...fact });
    return fact;
  }

  async closeCanonicalFact(factId: string, validToIso: string): Promise<void> {
    const existing = this.facts.get(factId);
    if (existing) {
      this.facts.set(factId, { ...existing, validTo: validToIso });
    }
  }

  async appendWorldEvent(event: WorldEvent): Promise<WorldEvent> {
    this.events.push({ ...event });
    return event;
  }

  async searchWorldEvents(params: {
    nodeId?: string;
    queryEmbedding?: number[];
    limit: number;
  }): Promise<WorldEvent[]> {
    const filtered = this.events.filter((e) => !params.nodeId || e.nodeId === params.nodeId);
    return filtered.slice(-params.limit);
  }

  async incrementRoomSeq(
    roomId: string,
    bumpEpoch = false,
  ): Promise<{ roomSeq: number; roomEpoch: number }> {
    const node = this.nodes.get(roomId);
    if (!node) throw new Error(`Room not found: ${roomId}`);
    const nextSeq = node.roomSeq + 1;
    const nextEpoch = bumpEpoch ? node.roomEpoch + 1 : node.roomEpoch;
    this.nodes.set(roomId, { ...node, roomSeq: nextSeq, roomEpoch: nextEpoch });
    return { roomSeq: nextSeq, roomEpoch: nextEpoch };
  }
}

export class InMemoryNpcRepository implements NpcRepository {
  private readonly npcs = new Map<string, NpcRecord>();
  private readonly relations = new Map<string, NpcPlayerRelation>();

  async getById(npcId: string): Promise<NpcRecord | null> {
    return this.npcs.get(npcId) ?? null;
  }

  async listByNode(nodeId: string, onlyAlive = true): Promise<NpcRecord[]> {
    return [...this.npcs.values()].filter(
      (n) => n.currentNodeId === nodeId && (!onlyAlive || n.isAlive),
    );
  }

  async upsertNpc(npc: NpcRecord): Promise<NpcRecord> {
    this.npcs.set(npc.id, { ...npc });
    return npc;
  }

  async getRelation(npcId: string, playerId: string): Promise<NpcPlayerRelation | null> {
    return this.relations.get(`${npcId}::${playerId}`) ?? null;
  }

  async upsertRelation(relation: NpcPlayerRelation): Promise<NpcPlayerRelation> {
    this.relations.set(`${relation.npcId}::${relation.playerId}`, { ...relation });
    return relation;
  }

  async markDead(
    npcId: string,
    diedAtIso: string,
    deathCauseEventId: string | null,
  ): Promise<NpcRecord | null> {
    const existing = this.npcs.get(npcId);
    if (!existing) return null;
    const updated: NpcRecord = {
      ...existing,
      isAlive: false,
      diedAt: diedAtIso,
      deathCauseEventId,
      version: existing.version + 1,
    };
    this.npcs.set(npcId, updated);
    return updated;
  }
}

export class InMemoryPlayerRepository implements PlayerRepository {
  private readonly players = new Map<string, PlayerRecord>();
  private readonly physics = new Map<string, PlayerHiddenPhysics>();

  async getById(playerId: string): Promise<PlayerRecord | null> {
    return this.players.get(playerId) ?? null;
  }

  async listByNode(nodeId: string): Promise<PlayerRecord[]> {
    return [...this.players.values()].filter((p) => p.currentNodeId === nodeId);
  }

  async upsertPlayer(player: PlayerRecord): Promise<PlayerRecord> {
    this.players.set(player.id, { ...player });
    return player;
  }

  async getHiddenPhysics(playerId: string): Promise<PlayerHiddenPhysics | null> {
    const p = this.physics.get(playerId);
    return p ? { ...p, activeWounds: [...p.activeWounds], tags: [...p.tags] } : null;
  }

  async saveHiddenPhysicsCas(
    physics: PlayerHiddenPhysics,
    expectedVersion: number,
  ): Promise<PlayerHiddenPhysics | null> {
    const existing = this.physics.get(physics.playerId);
    if (existing && existing.version !== expectedVersion) {
      return null;
    }
    const next: PlayerHiddenPhysics = {
      ...physics,
      version: existing ? existing.version + 1 : 1,
    };
    this.physics.set(physics.playerId, next);
    return next;
  }
}

export class InMemoryAxiomRepository implements AxiomRepository {
  private readonly axioms = new Map<string, WorldAxiom>();

  async listActiveAxioms(): Promise<WorldAxiom[]> {
    return [...this.axioms.values()]
      .filter((a) => a.isActive)
      .sort((a, b) => a.priorityOrder - b.priorityOrder);
  }

  async getByCode(axiomCode: string): Promise<WorldAxiom | null> {
    return this.axioms.get(axiomCode) ?? null;
  }

  async upsertAxiom(axiom: WorldAxiom): Promise<WorldAxiom> {
    this.axioms.set(axiom.axiomCode, { ...axiom });
    return axiom;
  }
}

export class InMemoryPrecedentRepository implements PrecedentRepository {
  private readonly precedents = new Map<string, PrecedentRecord>();

  async getById(precedentId: string): Promise<PrecedentRecord | null> {
    return this.precedents.get(precedentId) ?? null;
  }

  async getByCode(precedentCode: string): Promise<PrecedentRecord | null> {
    for (const p of this.precedents.values()) {
      if (p.precedentCode === precedentCode) return p;
    }
    return null;
  }

  async searchSimilar(params: {
    queryEmbedding: number[];
    minSimilarity?: number;
    topK?: number;
    onlyFrozenCanon?: boolean;
  }): Promise<PrecedentMatch[]> {
    const minSim = params.minSimilarity ?? 0.78;
    const topK = params.topK ?? 3;
    const results: PrecedentMatch[] = [];

    for (const p of this.precedents.values()) {
      if (params.onlyFrozenCanon && p.status !== 'FROZEN_CANON') continue;
      if (!p.embedding || p.embedding.length === 0) continue;
      const sim = cosineSimilarity(params.queryEmbedding, p.embedding);
      if (sim >= minSim) {
        results.push({ precedent: p, similarity: sim });
      }
    }

    return results.sort((a, b) => b.similarity - a.similarity).slice(0, topK);
  }

  async upsertPrecedent(precedent: PrecedentRecord): Promise<PrecedentRecord> {
    this.precedents.set(precedent.id, { ...precedent });
    return precedent;
  }

  async incrementHitCount(precedentId: string): Promise<void> {
    const existing = this.precedents.get(precedentId);
    if (existing) {
      this.precedents.set(precedentId, { ...existing, hitCount: existing.hitCount + 1 });
    }
  }
}

/**
 * Atomic in-memory CAS `UniqueRepository` mirroring PostgreSQL `world_uniques`
 * constraints (`CHECK` owner/state, partial UNIQUE on `owner_player_id`,
 * optimistic CAS `version`, and `FOR UPDATE SKIP LOCKED` pool draw).
 */
export class InMemoryUniqueRepository implements UniqueRepository {
  private readonly uniques = new Map<string, WorldUniqueRecord>();
  private readonly lineage: UniqueLineageEntry[] = [];
  private nextLineageId = 1;

  constructor(private readonly clock: ClockPort) {}

  async getById(uniqueId: string): Promise<WorldUniqueRecord | null> {
    const u = this.uniques.get(uniqueId);
    return u ? { ...u } : null;
  }

  async getBySlug(slug: string): Promise<WorldUniqueRecord | null> {
    for (const u of this.uniques.values()) {
      if (u.slug === slug) return { ...u };
    }
    return null;
  }

  async getActiveByOwner(playerId: string): Promise<WorldUniqueRecord | null> {
    for (const u of this.uniques.values()) {
      if (u.ownerPlayerId === playerId && (u.state === 'ATTUNED' || u.state === 'DORMANT_GRACE')) {
        return { ...u };
      }
    }
    return null;
  }

  async listByState(state: UniqueState): Promise<WorldUniqueRecord[]> {
    return [...this.uniques.values()].filter((u) => u.state === state).map((u) => ({ ...u }));
  }

  async mintUnique(record: WorldUniqueRecord, lineageNote: string): Promise<WorldUniqueRecord> {
    if (this.uniques.has(record.uniqueId)) {
      throw new Error(`Duplicate uniqueId: ${record.uniqueId}`);
    }
    for (const existing of this.uniques.values()) {
      if (existing.slug === record.slug) {
        throw new Error(`Duplicate unique slug: ${record.slug}`);
      }
    }
    const stored = { ...record };
    this.uniques.set(stored.uniqueId, stored);
    await this.appendLineage({
      uniqueId: stored.uniqueId,
      eventType: 'MINTED',
      fromPlayerId: null,
      toPlayerId: stored.ownerPlayerId,
      nodeId: stored.manifestedNodeId,
      chronicleNote: lineageNote,
      occurredAt: this.clock.now().toISOString(),
    });
    return { ...stored };
  }

  async drawFromPoolForManifestation(
    nodeId: string,
    chronicleNote: string,
  ): Promise<WorldUniqueRecord | null> {
    for (const u of this.uniques.values()) {
      if (u.state === 'UNMANIFESTED_POOL') {
        const nowIso = this.clock.now().toISOString();
        const next: WorldUniqueRecord = {
          ...u,
          state: 'MANIFESTED_WORLD',
          ownerPlayerId: null,
          manifestedNodeId: nodeId,
          version: u.version + 1,
          updatedAt: nowIso,
        };
        this.uniques.set(next.uniqueId, next);
        await this.appendLineage({
          uniqueId: next.uniqueId,
          eventType: 'MANIFESTED',
          fromPlayerId: null,
          toPlayerId: null,
          nodeId,
          chronicleNote,
          occurredAt: nowIso,
        });
        return { ...next };
      }
    }
    return null;
  }

  /**
   * Synchronous atomic check-and-swap inside the JS event loop before any await,
   * guaranteeing that 20 concurrent `Promise.all` claims produce EXACTLY 1 winner
   * and 19 CAS_CONFLICT/NOT_MANIFESTED rejections!
   */
  async claimManifestedUnique(params: {
    uniqueId: string;
    roomId: string;
    winnerPlayerId: string;
    expectedVersion: number;
    chronicleNote: string;
  }): Promise<ClaimUniqueResult> {
    const existing = this.uniques.get(params.uniqueId);
    if (!existing) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (existing.version !== params.expectedVersion) {
      return { ok: false, reason: 'CAS_CONFLICT' };
    }
    if (existing.state !== 'MANIFESTED_WORLD') {
      return { ok: false, reason: 'NOT_MANIFESTED' };
    }
    if (existing.manifestedNodeId !== params.roomId) {
      return { ok: false, reason: 'WRONG_ROOM' };
    }

    // Enforce partial UNIQUE index: at most 1 active unique per player
    for (const u of this.uniques.values()) {
      if (
        u.ownerPlayerId === params.winnerPlayerId &&
        (u.state === 'ATTUNED' || u.state === 'DORMANT_GRACE')
      ) {
        return { ok: false, reason: 'OWNER_LIMIT_REACHED' };
      }
    }

    const nowIso = this.clock.now().toISOString();
    const updated: WorldUniqueRecord = {
      ...existing,
      state: 'ATTUNED',
      ownerPlayerId: params.winnerPlayerId,
      manifestedNodeId: null,
      attunedAt: nowIso,
      lastActiveAt: nowIso,
      version: existing.version + 1,
      updatedAt: nowIso,
    };
    this.uniques.set(updated.uniqueId, updated);

    this.lineage.push({
      id: this.nextLineageId++,
      uniqueId: updated.uniqueId,
      eventType: 'CLAIMED',
      fromPlayerId: null,
      toPlayerId: params.winnerPlayerId,
      nodeId: params.roomId,
      chronicleNote: params.chronicleNote,
      occurredAt: nowIso,
    });

    return { ok: true, record: { ...updated } };
  }

  async updateStateCas(params: {
    uniqueId: string;
    expectedVersion: number;
    nextState: UniqueState;
    ownerPlayerId: string | null;
    manifestedNodeId: string | null;
    chronicleNote: string;
    eventType: string;
  }): Promise<WorldUniqueRecord | null> {
    const existing = this.uniques.get(params.uniqueId);
    if (!existing || existing.version !== params.expectedVersion) {
      return null;
    }

    const nowIso = this.clock.now().toISOString();
    const shouldRefreshActivity =
      params.eventType === 'ACTIVITY_TOUCHED' ||
      params.eventType === 'GRACE_RENEWED' ||
      params.eventType === 'VOLUNTARY_TRANSFER';

    const updated: WorldUniqueRecord = {
      ...existing,
      state: params.nextState,
      ownerPlayerId: params.ownerPlayerId,
      manifestedNodeId: params.manifestedNodeId,
      lastActiveAt: shouldRefreshActivity ? nowIso : existing.lastActiveAt,
      version: existing.version + 1,
      updatedAt: nowIso,
    };
    this.uniques.set(updated.uniqueId, updated);

    this.lineage.push({
      id: this.nextLineageId++,
      uniqueId: updated.uniqueId,
      eventType: params.eventType,
      fromPlayerId: existing.ownerPlayerId,
      toPlayerId: params.ownerPlayerId,
      nodeId: params.manifestedNodeId,
      chronicleNote: params.chronicleNote,
      occurredAt: nowIso,
    });

    return { ...updated };
  }

  async listDormancyCandidates(_nowIso: string): Promise<WorldUniqueRecord[]> {
    return [...this.uniques.values()]
      .filter((u) => u.state === 'ATTUNED' || u.state === 'DORMANT_GRACE')
      .map((u) => ({ ...u }));
  }

  async appendLineage(entry: UniqueLineageEntry): Promise<UniqueLineageEntry> {
    const stored = { ...entry, id: this.nextLineageId++ };
    this.lineage.push(stored);
    return stored;
  }

  async listLineage(uniqueId: string): Promise<UniqueLineageEntry[]> {
    return this.lineage.filter((e) => e.uniqueId === uniqueId).map((e) => ({ ...e }));
  }
}

export class InMemoryVerdictAuditRepository implements VerdictAuditRepository {
  private readonly records: VerdictAuditRecord[] = [];
  private nextId = 1;

  async appendAudit(record: VerdictAuditRecord): Promise<VerdictAuditRecord> {
    const stored: VerdictAuditRecord = { ...record, id: this.nextId++ };
    this.records.push(stored);
    return stored;
  }

  async listByRoom(roomId: string, limit = 50): Promise<VerdictAuditRecord[]> {
    return this.records.filter((r) => r.roomId === roomId).slice(-limit);
  }

  async listByActor(actorId: string, limit = 50): Promise<VerdictAuditRecord[]> {
    return this.records.filter((r) => r.actorIds.includes(actorId)).slice(-limit);
  }
}

export class InMemoryChronicleRepository implements ChronicleRepository {
  private readonly publicNarrations = new Map<string, RoomPublicNarration>();
  private readonly entries: PlayerChronicleEntry[] = [];
  private nextId = 1;

  async savePublicNarration(narration: RoomPublicNarration): Promise<RoomPublicNarration> {
    this.publicNarrations.set(narration.id, { ...narration });
    return narration;
  }

  async appendChronicleEntry(entry: PlayerChronicleEntry): Promise<PlayerChronicleEntry> {
    const stored: PlayerChronicleEntry = { ...entry, id: this.nextId++ };
    this.entries.push(stored);
    return stored;
  }

  async listChronicleAfterCursor(params: {
    playerId: string;
    afterCursorId: number;
    limit?: number;
  }): Promise<Array<PlayerChronicleEntry & { publicProseText?: string | null }>> {
    return this.entries
      .filter((e) => e.playerId === params.playerId && (e.id ?? 0) > params.afterCursorId)
      .slice(0, params.limit ?? 50)
      .map((e) => ({
        ...e,
        publicProseText: e.publicNarrationId
          ? (this.publicNarrations.get(e.publicNarrationId)?.publicProseText ?? null)
          : null,
      }));
  }
}

export interface InMemoryHarnessRepos {
  readonly clock: VirtualClock;
  readonly worldRepo: InMemoryWorldRepository;
  readonly npcRepo: InMemoryNpcRepository;
  readonly playerRepo: InMemoryPlayerRepository;
  readonly axiomRepo: InMemoryAxiomRepository;
  readonly precedentRepo: InMemoryPrecedentRepository;
  readonly uniqueRepo: InMemoryUniqueRepository;
  readonly auditRepo: InMemoryVerdictAuditRepository;
  readonly chronicleRepo: InMemoryChronicleRepository;
}

export function createInMemoryHarnessRepos(initialIso?: string): InMemoryHarnessRepos {
  const clock = new VirtualClock(initialIso);
  return {
    clock,
    worldRepo: new InMemoryWorldRepository(),
    npcRepo: new InMemoryNpcRepository(),
    playerRepo: new InMemoryPlayerRepository(),
    axiomRepo: new InMemoryAxiomRepository(),
    precedentRepo: new InMemoryPrecedentRepository(),
    uniqueRepo: new InMemoryUniqueRepository(clock),
    auditRepo: new InMemoryVerdictAuditRepository(),
    chronicleRepo: new InMemoryChronicleRepository(),
  };
}
