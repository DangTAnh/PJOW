import type { z } from 'zod';
import type {
  CanonicalFact,
  Faction,
  FactionTerritory,
  NpcPlayerRelation,
  NpcRecord,
  PlayerChronicleEntry,
  PlayerRecord,
  PrecedentRecord,
  RoomPublicNarration,
  UniqueLineageEntry,
  VerdictAuditRecord,
  WorldAxiom,
  WorldEdge,
  WorldEvent,
  WorldNode,
  WorldUniqueRecord,
} from './entities.js';
import type { UniqueState } from './enums.js';
import type { PlayerHiddenPhysics } from './physics.js';

/* -------------------------------------------------------------------------- */
/* LLM Client Port (Provider-Agnostic — D13, D15)                             */
/* -------------------------------------------------------------------------- */

export type LlmTier =
  | 'NANO_CLASSIFIER'
  | 'FAST_WORKHORSE'
  | 'MID_CREATIVE'
  | 'FRONTIER_REASONER';

export interface CacheSegment {
  cacheKey: string;
  ttl: '5m' | '1h' | 'IMPLICIT';
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
}

export interface ToolCallRequest {
  callId: string;
  name: string;
  argumentsJson: Record<string, unknown>;
}

export interface LlmRequest {
  tier: LlmTier;
  purpose: string;
  systemSegments: CacheSegment[];
  userPayload: string;
  temperature?: number;
  maxOutputTokens?: number;
  /** Must default to 0 on routine turns; 500–1,500 ONLY for On-Demand Reasoning (D15). */
  thinkingBudget?: number;
  tools?: ToolDefinition[];
  maxToolRounds?: number;
  allowDarkFantasyFallback?: boolean;
}

export interface LlmUsageReceipt {
  provider: string;
  modelId: string;
  inputTokens: number;
  cachedReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  costMicroUsd: number;
  latencyMs: number;
  wasRefusalFallback: boolean;
}

export interface LlmTextResponse {
  text: string;
  toolCalls?: ToolCallRequest[];
  usage: LlmUsageReceipt;
}

export interface LlmJsonResponse<T> {
  data: T;
  usage: LlmUsageReceipt;
}

export interface LlmStreamChunk {
  delta?: string;
  done?: boolean;
  usage?: LlmUsageReceipt;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmTextResponse>;
  completeJson<T>(
    req: LlmRequest,
    schema: z.ZodType<T>,
  ): Promise<LlmJsonResponse<T>>;
  streamText(req: LlmRequest): AsyncIterable<LlmStreamChunk>;
  embed(texts: string[]): Promise<number[][]>;
}

/* -------------------------------------------------------------------------- */
/* Infrastructure Utility Ports (Locking & Clock)                             */
/* -------------------------------------------------------------------------- */

export interface LockHandle {
  key: string;
  release(): Promise<void>;
}

export interface LockManager {
  /** Acquires a single-flight lock (e.g., `materialize:{node_id}`), or null if busy. */
  acquire(key: string, ttlMs: number): Promise<LockHandle | null>;
  /** Executes `fn` exclusively under `key`, waiting up to `waitTimeoutMs` if contested. */
  withLock<T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    waitTimeoutMs?: number,
  ): Promise<T>;
}

export interface ClockPort {
  now(): Date;
  nowMs(): number;
}

/* -------------------------------------------------------------------------- */
/* Domain Repository Ports (100% Decoupled from PostgreSQL / Redis Drivers)   */
/* -------------------------------------------------------------------------- */

export interface WorldRepository {
  getNodeById(nodeId: string): Promise<WorldNode | null>;
  getNodeByPath(ltreePath: string): Promise<WorldNode | null>;
  getAncestors(ltreePath: string): Promise<WorldNode[]>;
  getChildren(parentId: string): Promise<WorldNode[]>;
  getNeighbors(nodeId: string): Promise<Array<{ edge: WorldEdge; node: WorldNode }>>;
  upsertNode(node: WorldNode): Promise<WorldNode>;
  upsertEdge(edge: WorldEdge): Promise<WorldEdge>;
  getEdgesFrom(nodeId: string): Promise<WorldEdge[]>;
  listCanonicalFacts(scopeNodeId: string, onlyActive?: boolean): Promise<CanonicalFact[]>;
  appendCanonicalFact(fact: CanonicalFact): Promise<CanonicalFact>;
  closeCanonicalFact(factId: string, validToIso: string): Promise<void>;
  appendWorldEvent(event: WorldEvent): Promise<WorldEvent>;
  searchWorldEvents(params: {
    nodeId?: string;
    queryEmbedding?: number[];
    limit: number;
  }): Promise<WorldEvent[]>;
  incrementRoomSeq(roomId: string, bumpEpoch?: boolean): Promise<{ roomSeq: number; roomEpoch: number }>;
}

export interface NpcRepository {
  getById(npcId: string): Promise<NpcRecord | null>;
  listByNode(nodeId: string, onlyAlive?: boolean): Promise<NpcRecord[]>;
  upsertNpc(npc: NpcRecord): Promise<NpcRecord>;
  getRelation(npcId: string, playerId: string): Promise<NpcPlayerRelation | null>;
  upsertRelation(relation: NpcPlayerRelation): Promise<NpcPlayerRelation>;
  markDead(npcId: string, diedAtIso: string, deathCauseEventId: string | null): Promise<NpcRecord | null>;
}

export interface FactionRepository {
  getFactionById(factionId: string): Promise<Faction | null>;
  listFactions(): Promise<Faction[]>;
  upsertFaction(faction: Faction): Promise<Faction>;
  getTerritoryByNode(nodeId: string): Promise<FactionTerritory | null>;
  listTerritoriesByFaction(factionId: string): Promise<FactionTerritory[]>;
  upsertTerritory(territory: FactionTerritory): Promise<FactionTerritory>;
}

export interface PlayerRepository {
  getById(playerId: string): Promise<PlayerRecord | null>;
  listByNode(nodeId: string): Promise<PlayerRecord[]>;
  upsertPlayer(player: PlayerRecord): Promise<PlayerRecord>;
  getHiddenPhysics(playerId: string): Promise<PlayerHiddenPhysics | null>;
  /** Optimistic CAS save using `expectedVersion`; returns null on version conflict. */
  saveHiddenPhysicsCas(
    physics: PlayerHiddenPhysics,
    expectedVersion: number,
  ): Promise<PlayerHiddenPhysics | null>;
}

export interface AxiomRepository {
  listActiveAxioms(): Promise<WorldAxiom[]>;
  getByCode(axiomCode: string): Promise<WorldAxiom | null>;
  upsertAxiom(axiom: WorldAxiom): Promise<WorldAxiom>;
}

export interface PrecedentMatch {
  precedent: PrecedentRecord;
  similarity: number;
}

export interface PrecedentRepository {
  getById(precedentId: string): Promise<PrecedentRecord | null>;
  getByCode(precedentCode: string): Promise<PrecedentRecord | null>;
  searchSimilar(params: {
    queryEmbedding: number[];
    minSimilarity?: number;
    topK?: number;
    onlyFrozenCanon?: boolean;
  }): Promise<PrecedentMatch[]>;
  upsertPrecedent(precedent: PrecedentRecord): Promise<PrecedentRecord>;
  incrementHitCount(precedentId: string): Promise<void>;
}

export type ClaimUniqueResult =
  | { ok: true; record: WorldUniqueRecord }
  | { ok: false; reason: 'NOT_FOUND' | 'NOT_MANIFESTED' | 'WRONG_ROOM' | 'CAS_CONFLICT' | 'OWNER_LIMIT_REACHED' };

export interface UniqueRepository {
  getById(uniqueId: string): Promise<WorldUniqueRecord | null>;
  getBySlug(slug: string): Promise<WorldUniqueRecord | null>;
  getActiveByOwner(playerId: string): Promise<WorldUniqueRecord | null>;
  listByState(state: UniqueState): Promise<WorldUniqueRecord[]>;
  mintUnique(record: WorldUniqueRecord, lineageNote: string): Promise<WorldUniqueRecord>;
  /** Atomically draws one UNMANIFESTED_POOL unique (SKIP LOCKED semantics) and manifests it at `nodeId`. */
  drawFromPoolForManifestation(nodeId: string, chronicleNote: string): Promise<WorldUniqueRecord | null>;
  /**
   * Atomic CAS claim (`WHERE unique_id=$1 AND state='MANIFESTED_WORLD' AND manifested_node_id=$2 AND version=$3`)
   * plus single-active-unique-per-player enforcement and lineage append.
   */
  claimManifestedUnique(params: {
    uniqueId: string;
    roomId: string;
    winnerPlayerId: string;
    expectedVersion: number;
    chronicleNote: string;
  }): Promise<ClaimUniqueResult>;
  updateStateCas(params: {
    uniqueId: string;
    expectedVersion: number;
    nextState: UniqueState;
    ownerPlayerId: string | null;
    manifestedNodeId: string | null;
    chronicleNote: string;
    eventType: string;
  }): Promise<WorldUniqueRecord | null>;
  listDormancyCandidates(nowIso: string): Promise<WorldUniqueRecord[]>;
  appendLineage(entry: UniqueLineageEntry): Promise<UniqueLineageEntry>;
  listLineage(uniqueId: string): Promise<UniqueLineageEntry[]>;
}

export interface VerdictAuditRepository {
  appendAudit(record: VerdictAuditRecord): Promise<VerdictAuditRecord>;
  listByRoom(roomId: string, limit?: number): Promise<VerdictAuditRecord[]>;
  listByActor(actorId: string, limit?: number): Promise<VerdictAuditRecord[]>;
}

export interface ChronicleRepository {
  savePublicNarration(narration: RoomPublicNarration): Promise<RoomPublicNarration>;
  appendChronicleEntry(entry: PlayerChronicleEntry): Promise<PlayerChronicleEntry>;
  listChronicleAfterCursor(params: {
    playerId: string;
    afterCursorId: number;
    limit?: number;
  }): Promise<Array<PlayerChronicleEntry & { publicProseText?: string | null }>>;
}
