import type {
  CanonicalFact,
  ClockPort,
  Faction,
  FactionRepository,
  FactionTerritory,
  LockHandle,
  LockManager,
  NpcPlayerRelation,
  NpcRecord,
  NpcRepository,
  WorldEdge,
  WorldEvent,
  WorldNode,
  WorldRepository,
} from '@pjow/shared-contracts';
import { isLtreeAncestor } from '../lod/ltree.js';

export class InMemoryClock implements ClockPort {
  private currentMs: number;

  constructor(initialIso = '2026-12-01T12:00:00.000Z') {
    this.currentMs = new Date(initialIso).getTime();
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  nowMs(): number {
    return this.currentMs;
  }

  nowIso(): string {
    return new Date(this.currentMs).toISOString();
  }

  advanceSeconds(seconds: number): void {
    this.currentMs += Math.round(seconds * 1000);
  }

  advanceHours(hours: number): void {
    this.advanceSeconds(hours * 3600);
  }

  advanceDays(days: number): void {
    this.advanceSeconds(days * 86400);
  }

  setIso(iso: string): void {
    this.currentMs = new Date(iso).getTime();
  }
}

interface ActiveLockEntry {
  token: string;
  expiresAtMs: number;
  waiters: Array<() => void>;
}

/**
 * Deterministic in-memory single-flight LockManager matching Redis SET NX PX + PubSub wakeup semantics.
 */
export class InMemoryLockManager implements LockManager {
  private readonly locks = new Map<string, ActiveLockEntry>();
  private readonly clock: ClockPort;
  private tokenSeq = 0;

  constructor(clock: ClockPort) {
    this.clock = clock;
  }

  private pruneExpired(key: string): void {
    const entry = this.locks.get(key);
    if (entry && entry.expiresAtMs <= this.clock.nowMs()) {
      this.locks.delete(key);
      const next = entry.waiters.shift();
      if (next) next();
    }
  }

  async acquire(key: string, ttlMs: number): Promise<LockHandle | null> {
    this.pruneExpired(key);
    if (this.locks.has(key)) {
      return null;
    }
    const token = `tok_${++this.tokenSeq}`;
    const entry: ActiveLockEntry = {
      token,
      expiresAtMs: this.clock.nowMs() + ttlMs,
      waiters: [],
    };
    this.locks.set(key, entry);

    return {
      key,
      release: async () => {
        const current = this.locks.get(key);
        if (current && current.token === token) {
          this.locks.delete(key);
          for (const wake of current.waiters) {
            wake();
          }
        }
      },
    };
  }

  async withLock<T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    waitTimeoutMs = 15_000,
  ): Promise<T> {
    const deadlineWallMs = Date.now() + waitTimeoutMs;

    while (true) {
      const handle = await this.acquire(key, ttlMs);
      if (handle) {
        try {
          return await fn();
        } finally {
          await handle.release();
        }
      }

      const remaining = deadlineWallMs - Date.now();
      if (remaining <= 0) {
        throw new Error(`Lock acquisition timeout for key "${key}" after ${waitTimeoutMs}ms`);
      }

      const existing = this.locks.get(key);
      if (!existing) {
        continue;
      }

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 25));
        existing.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class InMemoryWorldRepository implements WorldRepository {
  private readonly nodes = new Map<string, WorldNode>();
  private readonly edges = new Map<string, WorldEdge>();
  private readonly facts = new Map<string, CanonicalFact>();
  private readonly events: WorldEvent[] = [];

  async getNodeById(nodeId: string): Promise<WorldNode | null> {
    const node = this.nodes.get(nodeId);
    return node ? structuredClone(node) : null;
  }

  async getNodeByPath(ltreePath: string): Promise<WorldNode | null> {
    for (const node of this.nodes.values()) {
      if (node.path === ltreePath) return structuredClone(node);
    }
    return null;
  }

  async listAllNodes(): Promise<WorldNode[]> {
    return Array.from(this.nodes.values()).map((n) => structuredClone(n));
  }

  async getAncestors(ltreePath: string): Promise<WorldNode[]> {
    const matched: WorldNode[] = [];
    for (const node of this.nodes.values()) {
      if (isLtreeAncestor(node.path, ltreePath)) {
        matched.push(structuredClone(node));
      }
    }
    matched.sort((a, b) => a.path.split('.').length - b.path.split('.').length);
    return matched;
  }

  async getChildren(parentId: string): Promise<WorldNode[]> {
    const result: WorldNode[] = [];
    for (const node of this.nodes.values()) {
      if (node.parentId === parentId) {
        result.push(structuredClone(node));
      }
    }
    return result;
  }

  async getEdgesFrom(nodeId: string): Promise<WorldEdge[]> {
    const result: WorldEdge[] = [];
    for (const edge of this.edges.values()) {
      if (edge.fromNodeId === nodeId || (edge.isBidirectional && edge.toNodeId === nodeId)) {
        result.push(structuredClone(edge));
      }
    }
    return result;
  }

  async getNeighbors(nodeId: string): Promise<Array<{ edge: WorldEdge; node: WorldNode }>> {
    const edges = await this.getEdgesFrom(nodeId);
    const out: Array<{ edge: WorldEdge; node: WorldNode }> = [];
    for (const edge of edges) {
      const otherId = edge.fromNodeId === nodeId ? edge.toNodeId : edge.fromNodeId;
      const other = this.nodes.get(otherId);
      if (other) {
        out.push({ edge: structuredClone(edge), node: structuredClone(other) });
      }
    }
    return out;
  }

  async upsertNode(node: WorldNode): Promise<WorldNode> {
    const copy = structuredClone(node);
    this.nodes.set(copy.id, copy);
    return structuredClone(copy);
  }

  async upsertEdge(edge: WorldEdge): Promise<WorldEdge> {
    const copy = structuredClone(edge);
    this.edges.set(copy.id, copy);
    return structuredClone(copy);
  }

  async listCanonicalFacts(scopeNodeId: string, onlyActive = true): Promise<CanonicalFact[]> {
    const result: CanonicalFact[] = [];
    for (const fact of this.facts.values()) {
      if (fact.scopeNodeId !== scopeNodeId) continue;
      if (onlyActive && fact.validTo !== null) continue;
      result.push(structuredClone(fact));
    }
    result.sort((a, b) => b.salience - a.salience);
    return result;
  }

  async appendCanonicalFact(fact: CanonicalFact): Promise<CanonicalFact> {
    const copy = structuredClone(fact);
    this.facts.set(copy.id, copy);
    return structuredClone(copy);
  }

  async closeCanonicalFact(factId: string, validToIso: string): Promise<void> {
    const existing = this.facts.get(factId);
    if (existing) {
      existing.validTo = validToIso;
    }
  }

  async appendWorldEvent(event: WorldEvent): Promise<WorldEvent> {
    const copy = structuredClone(event);
    const existingIdx = this.events.findIndex((e) => e.id === copy.id);
    if (existingIdx >= 0) {
      this.events[existingIdx] = copy;
    } else {
      this.events.push(copy);
    }
    return structuredClone(copy);
  }

  async searchWorldEvents(params: {
    nodeId?: string;
    queryEmbedding?: number[];
    limit: number;
  }): Promise<WorldEvent[]> {
    let candidates = this.events.filter((e) =>
      params.nodeId ? e.nodeId === params.nodeId : true,
    );

    if (params.queryEmbedding && params.queryEmbedding.length > 0) {
      const q = params.queryEmbedding;
      candidates = [...candidates].sort((a, b) => {
        const simA = a.embedding ? cosineSimilarity(q, a.embedding) : 0;
        const simB = b.embedding ? cosineSimilarity(q, b.embedding) : 0;
        return simB - simA;
      });
    } else {
      candidates = [...candidates].sort(
        (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
      );
    }

    return candidates.slice(0, params.limit).map((e) => structuredClone(e));
  }

  async incrementRoomSeq(
    roomId: string,
    bumpEpoch = false,
  ): Promise<{ roomSeq: number; roomEpoch: number }> {
    const node = this.nodes.get(roomId);
    if (!node) {
      throw new Error(`Room node "${roomId}" not found`);
    }
    node.roomSeq += 1;
    if (bumpEpoch) {
      node.roomEpoch += 1;
    }
    return { roomSeq: node.roomSeq, roomEpoch: node.roomEpoch };
  }
}

export class InMemoryNpcRepository implements NpcRepository {
  private readonly npcs = new Map<string, NpcRecord>();
  private readonly relations = new Map<string, NpcPlayerRelation>();

  private relationKey(npcId: string, playerId: string): string {
    return `${npcId}::${playerId}`;
  }

  async getById(npcId: string): Promise<NpcRecord | null> {
    const npc = this.npcs.get(npcId);
    return npc ? structuredClone(npc) : null;
  }

  async listByNode(nodeId: string, onlyAlive = true): Promise<NpcRecord[]> {
    const out: NpcRecord[] = [];
    for (const npc of this.npcs.values()) {
      if (npc.currentNodeId !== nodeId) continue;
      if (onlyAlive && !npc.isAlive) continue;
      out.push(structuredClone(npc));
    }
    return out;
  }

  async listAllNpcs(): Promise<NpcRecord[]> {
    return Array.from(this.npcs.values()).map((n) => structuredClone(n));
  }

  async upsertNpc(npc: NpcRecord): Promise<NpcRecord> {
    const copy = structuredClone(npc);
    this.npcs.set(copy.id, copy);
    return structuredClone(copy);
  }

  async getRelation(npcId: string, playerId: string): Promise<NpcPlayerRelation | null> {
    const rel = this.relations.get(this.relationKey(npcId, playerId));
    return rel ? structuredClone(rel) : null;
  }

  async upsertRelation(relation: NpcPlayerRelation): Promise<NpcPlayerRelation> {
    const copy = structuredClone(relation);
    this.relations.set(this.relationKey(copy.npcId, copy.playerId), copy);
    return structuredClone(copy);
  }

  async markDead(
    npcId: string,
    diedAtIso: string,
    deathCauseEventId: string | null,
  ): Promise<NpcRecord | null> {
    const npc = this.npcs.get(npcId);
    if (!npc) return null;
    npc.isAlive = false;
    npc.diedAt = diedAtIso;
    npc.deathCauseEventId = deathCauseEventId;
    npc.version += 1;
    npc.updatedAt = diedAtIso;
    return structuredClone(npc);
  }
}

export class InMemoryFactionRepository implements FactionRepository {
  private readonly factions = new Map<string, Faction>();
  private readonly territories = new Map<string, FactionTerritory>();

  async getFactionById(factionId: string): Promise<Faction | null> {
    const faction = this.factions.get(factionId);
    return faction ? structuredClone(faction) : null;
  }

  async listFactions(): Promise<Faction[]> {
    return Array.from(this.factions.values()).map((f) => structuredClone(f));
  }

  async upsertFaction(faction: Faction): Promise<Faction> {
    const copy = structuredClone(faction);
    this.factions.set(copy.id, copy);
    return structuredClone(copy);
  }

  async getTerritoryByNode(nodeId: string): Promise<FactionTerritory | null> {
    for (const territory of this.territories.values()) {
      if (territory.nodeId === nodeId) return structuredClone(territory);
    }
    return null;
  }

  async listTerritoriesByFaction(factionId: string): Promise<FactionTerritory[]> {
    const out: FactionTerritory[] = [];
    for (const territory of this.territories.values()) {
      if (territory.factionId === factionId) {
        out.push(structuredClone(territory));
      }
    }
    return out;
  }

  async listAllTerritories(): Promise<FactionTerritory[]> {
    return Array.from(this.territories.values()).map((t) => structuredClone(t));
  }

  async upsertTerritory(territory: FactionTerritory): Promise<FactionTerritory> {
    const copy = structuredClone(territory);
    this.territories.set(copy.id, copy);
    return structuredClone(copy);
  }
}

export interface InMemoryWorldRepos {
  worldRepo: InMemoryWorldRepository;
  npcRepo: InMemoryNpcRepository;
  factionRepo: InMemoryFactionRepository;
  lockManager: InMemoryLockManager;
  clock: InMemoryClock;
}

export function createInMemoryWorldRepos(
  initialIso = '2026-12-01T12:00:00.000Z',
): InMemoryWorldRepos {
  const clock = new InMemoryClock(initialIso);
  return {
    worldRepo: new InMemoryWorldRepository(),
    npcRepo: new InMemoryNpcRepository(),
    factionRepo: new InMemoryFactionRepository(),
    lockManager: new InMemoryLockManager(clock),
    clock,
  };
}
