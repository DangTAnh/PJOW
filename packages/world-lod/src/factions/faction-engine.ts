import {
  CanonicalFactSchema,
  FactionSchema,
  FactionTerritorySchema,
  WorldEdgeSchema,
  WorldEventSchema,
  WorldNodeSchema,
  type ClockPort,
  type Faction,
  type FactionRepository,
  type FactionTerritory,
  type WorldEdge,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';
import {
  computeAmbientManaDensity,
  deterministicSeedHash,
  joinLtreePath,
  slugToLtreeLabel,
} from '../lod/ltree.js';
import {
  CanonQuarantineFilter,
  DelayedRumorPropagationQueue,
  MutabilityZonePolicyEngine,
} from '../mutability/zones-and-rumors.js';

export type InfluenceVector = 'PVE_CONTRACT' | 'LOGISTICS' | 'INTRIGUE';

export interface PlayerNodeResources {
  copper: number;
  timber: number;
  stone: number;
  iron: number;
}

export const PLAYER_NODE_BLUEPRINT_COSTS: Record<
  'OUTPOST_POI' | 'WORKSHOP_POI' | 'FRONTIER_STRONGHOLD',
  { cost: PlayerNodeResources; buildDurationHours: number; targetLod: 'L4' | 'L5' }
> = {
  OUTPOST_POI: {
    cost: { copper: 500, timber: 120, stone: 40, iron: 25 },
    buildDurationHours: 6,
    targetLod: 'L5',
  },
  WORKSHOP_POI: {
    cost: { copper: 800, timber: 100, stone: 80, iron: 60 },
    buildDurationHours: 12,
    targetLod: 'L5',
  },
  FRONTIER_STRONGHOLD: {
    cost: { copper: 3500, timber: 450, stone: 600, iron: 220 },
    buildDurationHours: 72,
    targetLod: 'L4',
  },
};

export interface FactionEngineDeps {
  factionRepo: FactionRepository;
  worldRepo: WorldRepository;
  clock: ClockPort;
  policyEngine?: MutabilityZonePolicyEngine;
  quarantineFilter?: CanonQuarantineFilter;
  rumorQueue?: DelayedRumorPropagationQueue;
}

export interface FoundPlayerNodeResult {
  node: WorldNode;
  connectingEdge: WorldEdge;
  completesAt: string;
}

export class FactionPoliticsEngine {
  private readonly deps: FactionEngineDeps;
  private readonly policyEngine: MutabilityZonePolicyEngine;
  private readonly quarantineFilter: CanonQuarantineFilter;

  constructor(deps: FactionEngineDeps) {
    this.deps = deps;
    this.policyEngine = deps.policyEngine ?? new MutabilityZonePolicyEngine();
    this.quarantineFilter = deps.quarantineFilter ?? new CanonQuarantineFilter();
  }

  /**
   * Forms a player-founded guild/faction on the exact same mechanical substrate as NPC factions (D6).
   */
  async formPlayerFaction(params: {
    name: string;
    founderPlayerId: string;
    founderName: string;
    ideologyTags: string[];
    initialTreasury?: Partial<PlayerNodeResources>;
  }): Promise<Faction> {
    const sanitized = this.quarantineFilter.sanitizePlayerText({
      rawText: params.name,
      authorName: params.founderName,
      artifactKind: 'CHARTER',
      maxLength: 64,
    });
    if (!sanitized.accepted) {
      throw new Error(`Faction name rejected by Canon Quarantine: ${sanitized.rejectionReason}`);
    }

    const nowIso = this.deps.clock.now().toISOString();
    const id = `fac_player_${deterministicSeedHash(`${sanitized.quarantinedProse}:${params.founderPlayerId}`) >>> 0}`;

    const faction = FactionSchema.parse({
      id,
      name: sanitized.quarantinedProse,
      isPlayerFounded: true,
      leaderPlayerId: params.founderPlayerId,
      leaderNpcId: null,
      ideologyJson: { tags: params.ideologyTags },
      treasuryResourcesJson: {
        copper: params.initialTreasury?.copper ?? 0,
        timber: params.initialTreasury?.timber ?? 0,
        stone: params.initialTreasury?.stone ?? 0,
        iron: params.initialTreasury?.iron ?? 0,
      },
      influenceScore: 100,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    return this.deps.factionRepo.upsertFaction(faction);
  }

  /**
   * Applies PvE / Logistics / Intrigue influence to a frontier territory (`controlStrength` 0..1000).
   */
  async applyTerritoryInfluence(params: {
    nodeId: string;
    actingFactionId: string;
    vector: InfluenceVector;
    delta: number;
  }): Promise<FactionTerritory> {
    const territory = await this.deps.factionRepo.getTerritoryByNode(params.nodeId);
    if (!territory) {
      throw new Error(`No faction territory record found for node "${params.nodeId}"`);
    }

    const nowIso = this.deps.clock.now().toISOString();
    const isDefender = territory.factionId === params.actingFactionId;
    const signedChange = isDefender ? Math.abs(params.delta) : -Math.abs(params.delta);
    const nextControl = Math.max(0, Math.min(1000, territory.controlStrength + signedChange));

    let nextContestState = territory.contestState;
    let nextContestedBy = territory.contestedByFactionId;

    if (!isDefender && nextControl < 500) {
      nextContestedBy = params.actingFactionId;
      if (territory.contestState === 'STABLE') {
        nextContestState = 'CONTESTED';
      }
    } else if (isDefender && nextControl >= 650 && territory.contestState === 'CONTESTED') {
      nextContestState = 'STABLE';
      nextContestedBy = null;
    }

    const updated = FactionTerritorySchema.parse({
      ...territory,
      controlStrength: nextControl,
      contestState: nextContestState,
      contestedByFactionId: nextContestedBy,
      updatedAt: nowIso,
    });

    return this.deps.factionRepo.upsertTerritory(updated);
  }

  /**
   * Declares an opt-in Siege Reinforcement Window (24–48h real-time advance notice, D6/D7).
   * Strictly blocked in `CORE_HUB` and requires `controlStrength < 300` in `CIVILIZED_FRONTIER`.
   */
  async declareSiegeWindow(params: {
    nodeId: string;
    attackerFactionId: string;
    leadTimeHours?: number;
    windowDurationHours?: number;
  }): Promise<FactionTerritory> {
    const node = await this.deps.worldRepo.getNodeById(params.nodeId);
    if (!node) throw new Error(`Node "${params.nodeId}" not found`);

    if (node.mutabilityZone === 'CORE_HUB') {
      throw new Error('Sieges cannot be declared against CORE_HUB sanctuaries.');
    }

    const territory = await this.deps.factionRepo.getTerritoryByNode(params.nodeId);
    if (!territory) {
      throw new Error(`No faction territory exists on "${params.nodeId}"`);
    }
    if (territory.factionId === params.attackerFactionId) {
      throw new Error('A faction cannot declare a siege against its own territory.');
    }
    if (node.mutabilityZone === 'CIVILIZED_FRONTIER' && territory.controlStrength >= 300) {
      throw new Error(
        `Cannot declare frontier siege while defender controlStrength (${territory.controlStrength}) is >= 300.`,
      );
    }

    const leadHours = params.leadTimeHours ?? 24;
    if (leadHours < 24 || leadHours > 48) {
      throw new Error('Siege Reinforcement Window lead time must be between 24 and 48 real hours (D7).');
    }
    const durationHours = Math.max(2, Math.min(12, params.windowDurationHours ?? 4));

    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const startIso = new Date(nowMs + leadHours * 3600 * 1000).toISOString();
    const endIso = new Date(nowMs + (leadHours + durationHours) * 3600 * 1000).toISOString();

    const updated = FactionTerritorySchema.parse({
      ...territory,
      contestState: 'SIEGE_WARNING',
      contestedByFactionId: params.attackerFactionId,
      siegeWindowStartAt: startIso,
      siegeWindowEndAt: endIso,
      updatedAt: nowIso,
    });
    await this.deps.factionRepo.upsertTerritory(updated);

    const attacker = await this.deps.factionRepo.getFactionById(params.attackerFactionId);
    const event = WorldEventSchema.parse({
      id: `evt_siege_warn_${deterministicSeedHash(`${node.id}:${startIso}`) >>> 0}`,
      nodeId: node.id,
      eventType: 'SIEGE_WINDOW_DECLARED',
      severity: 4,
      actorIds: [params.attackerFactionId],
      witnessIds: ['faction_heralds'],
      summaryProse: `${attacker?.name ?? params.attackerFactionId} raised war-banners against ${node.name}; armed confrontation is set to break out within days.`,
      payloadJson: {
        attackerFactionId: params.attackerFactionId,
        defenderFactionId: territory.factionId,
        siegeWindowStartAt: startIso,
        siegeWindowEndAt: endIso,
      },
      propagatedUpToLevel: 'L2',
      occurredAt: nowIso,
    });
    await this.deps.worldRepo.appendWorldEvent(event);

    if (this.deps.rumorQueue) {
      await this.deps.rumorQueue.enqueueFromEvent({ event, carrierSpeedMultiplier: 2.0 });
    }

    return updated;
  }

  /**
   * Advances siege state transitions based on the 1:1 real-time clock.
   */
  async syncSiegeWindowState(nodeId: string): Promise<FactionTerritory | null> {
    const territory = await this.deps.factionRepo.getTerritoryByNode(nodeId);
    if (!territory || !territory.siegeWindowStartAt || !territory.siegeWindowEndAt) {
      return territory;
    }
    const nowMs = this.deps.clock.nowMs();
    const startMs = new Date(territory.siegeWindowStartAt).getTime();
    const endMs = new Date(territory.siegeWindowEndAt).getTime();
    const nowIso = this.deps.clock.now().toISOString();

    if (territory.contestState === 'SIEGE_WARNING' && nowMs >= startMs && nowMs < endMs) {
      const active = FactionTerritorySchema.parse({
        ...territory,
        contestState: 'UNDER_SIEGE',
        updatedAt: nowIso,
      });
      return this.deps.factionRepo.upsertTerritory(active);
    }

    if (territory.contestState === 'UNDER_SIEGE' && nowMs >= endMs) {
      const fell = territory.garrisonStrength <= 0 || territory.controlStrength <= 50;
      const next = FactionTerritorySchema.parse({
        ...territory,
        factionId: fell && territory.contestedByFactionId ? territory.contestedByFactionId : territory.factionId,
        controlStrength: fell ? 350 : Math.min(1000, territory.controlStrength + 150),
        contestState: fell ? 'FALLEN' : 'STABLE',
        contestedByFactionId: null,
        siegeWindowStartAt: null,
        siegeWindowEndAt: null,
        updatedAt: nowIso,
      });
      return this.deps.factionRepo.upsertTerritory(next);
    }

    return territory;
  }

  /**
   * Deterministic Player-Founded L4/L5 LOD Node Creation directly into `world_nodes` (D6).
   */
  async foundPlayerLodNode(params: {
    parentNodeId: string;
    founderPlayerId: string;
    founderName: string;
    factionId: string | null;
    blueprint: keyof typeof PLAYER_NODE_BLUEPRINT_COSTS;
    proposedName: string;
    resourcesSupplied: PlayerNodeResources;
  }): Promise<FoundPlayerNodeResult> {
    const parent = await this.deps.worldRepo.getNodeById(params.parentNodeId);
    if (!parent) throw new Error(`Parent node "${params.parentNodeId}" not found`);

    const policy = this.policyEngine.evaluateAction({
      zone: parent.mutabilityZone,
      actionKind: 'FOUND_PLAYER_NODE',
    });
    if (!policy.allowed) {
      throw new Error(policy.reason);
    }

    // In CIVILIZED_FRONTIER, founder's faction must hold territory authority
    if (parent.mutabilityZone === 'CIVILIZED_FRONTIER') {
      const territory = await this.deps.factionRepo.getTerritoryByNode(parent.id);
      if (territory && territory.factionId !== params.factionId) {
        throw new Error(
          `Building in CIVILIZED_FRONTIER node "${parent.name}" requires controlling faction charter.`,
        );
      }
    }

    const blueprintSpec = PLAYER_NODE_BLUEPRINT_COSTS[params.blueprint];
    const existingChildren = await this.deps.worldRepo.getChildren(parent.id);
    const slotBudget =
      typeof parent.skeletonJson.poiSlotBudget === 'number'
        ? parent.skeletonJson.poiSlotBudget
        : 5;
    if (existingChildren.length >= slotBudget) {
      throw new Error(
        `Parent node "${parent.name}" has exhausted its poiSlotBudget (${slotBudget}).`,
      );
    }

    // Deterministic resource validation
    const req = blueprintSpec.cost;
    const sup = params.resourcesSupplied;
    if (
      sup.copper < req.copper ||
      sup.timber < req.timber ||
      sup.stone < req.stone ||
      sup.iron < req.iron
    ) {
      throw new Error(
        `Insufficient resources for ${params.blueprint}: requires copper=${req.copper}, timber=${req.timber}, stone=${req.stone}, iron=${req.iron}.`,
      );
    }

    const sanitized = this.quarantineFilter.sanitizePlayerText({
      rawText: params.proposedName,
      authorName: params.founderName,
      artifactKind: 'SETTLEMENT_NAME',
      maxLength: 64,
    });
    if (!sanitized.accepted) {
      throw new Error(`Node name rejected by Canon Quarantine: ${sanitized.rejectionReason}`);
    }

    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const completesAt = new Date(
      nowMs + blueprintSpec.buildDurationHours * 3600 * 1000,
    ).toISOString();

    const slug = slugToLtreeLabel(sanitized.quarantinedProse);
    const path = joinLtreePath(parent.path, slug);
    const seedHash = deterministicSeedHash(`${parent.seedHash}:${path}`);
    const nodeId = `node_pf_${seedHash >>> 0}_${slug}`;
    const biome =
      typeof parent.skeletonJson.biome === 'string' ? parent.skeletonJson.biome : 'ash_marsh';

    const newNode = WorldNodeSchema.parse({
      id: nodeId,
      slug,
      name: sanitized.quarantinedProse,
      lodLevel: blueprintSpec.targetLod,
      path,
      parentId: parent.id,
      lodState: 'MATERIALIZED',
      mutabilityZone: parent.mutabilityZone,
      isInstancedTemplate: false,
      isPlayerFounded: true,
      foundedByFactionId: params.factionId,
      seedHash,
      skeletonJson: {
        biome,
        blueprint: params.blueprint,
        founderPlayerId: params.founderPlayerId,
        constructionState: 'UNDER_CONSTRUCTION',
        completesAt,
        structuralIntegrity: 100,
        daysAbandoned: 0,
        poiSlotBudget: blueprintSpec.targetLod === 'L4' ? 4 : 3,
      },
      skinJson: {
        canonicalSummary: `${sanitized.quarantinedProse}, a player-raised ${params.blueprint.toLowerCase().replace(/_/g, ' ')} founded near ${parent.name}.`,
        sensoryBaseline: `Fresh-hewn timber scaffolding and stacked stone outline the rising walls of ${sanitized.quarantinedProse}.`,
      },
      constraintEnvelope: {},
      ambientFlagsJson: { UNDER_CONSTRUCTION: true },
      ambientManaDensity: computeAmbientManaDensity({ biome, seedHash }),
      roomEpoch: 1,
      roomSeq: 0,
      macroTickVersion: parent.macroTickVersion,
      lastVisitedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await this.deps.worldRepo.upsertNode(newNode);

    const connectingEdge = WorldEdgeSchema.parse({
      id: `edge_${parent.id}_${newNode.id}`,
      ownerParentId: parent.id,
      fromNodeId: parent.id,
      toNodeId: newNode.id,
      edgeType: 'PLAYER_BUILT_TRACK',
      directionHint: 'outpost',
      isBidirectional: true,
      travelSecondsRealtime: 45,
      rumorLatencySeconds: 180,
      contractJson: { builtByPlayerId: params.founderPlayerId },
      createdAt: nowIso,
    });
    await this.deps.worldRepo.upsertEdge(connectingEdge);

    await this.deps.worldRepo.appendCanonicalFact(
      CanonicalFactSchema.parse({
        id: `fact_founded_${newNode.id}`,
        scopeNodeId: parent.id,
        factKey: `player_node:${newNode.id}`,
        factStatement: sanitized.archivistCanonSummary,
        salience: 65,
        isPublicKnowledge: true,
        sourceEventId: null,
        validFrom: nowIso,
        validTo: null,
        createdAt: nowIso,
      }),
    );

    return { node: newNode, connectingEdge, completesAt };
  }

  /**
   * Anti-clutter upkeep & ruin decay: abandoned player structures (> 21 days) turn into PvE RUINED sites.
   */
  async evaluatePlayerNodeUpkeep(params: {
    nodeId: string;
    upkeepPaid: boolean;
    daysSinceLastActivity: number;
  }): Promise<WorldNode> {
    const node = await this.deps.worldRepo.getNodeById(params.nodeId);
    if (!node) throw new Error(`Node "${params.nodeId}" not found`);
    if (!node.isPlayerFounded) return node;

    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const completesAt =
      typeof node.skeletonJson.completesAt === 'string' ? node.skeletonJson.completesAt : null;

    let constructionState =
      typeof node.skeletonJson.constructionState === 'string'
        ? node.skeletonJson.constructionState
        : 'ACTIVE';
    let integrity =
      typeof node.skeletonJson.structuralIntegrity === 'number'
        ? node.skeletonJson.structuralIntegrity
        : 100;

    if (
      constructionState === 'UNDER_CONSTRUCTION' &&
      completesAt &&
      nowMs >= new Date(completesAt).getTime()
    ) {
      constructionState = 'ACTIVE';
    }

    if (!params.upkeepPaid && params.daysSinceLastActivity >= 21) {
      constructionState = 'RUINED';
      integrity = Math.max(0, integrity - 60);
    }

    const updated: WorldNode = {
      ...node,
      skeletonJson: {
        ...node.skeletonJson,
        constructionState,
        structuralIntegrity: integrity,
        daysAbandoned: params.upkeepPaid ? 0 : params.daysSinceLastActivity,
      },
      ambientFlagsJson: {
        ...node.ambientFlagsJson,
        UNDER_CONSTRUCTION: constructionState === 'UNDER_CONSTRUCTION',
        ABANDONED_RUIN: constructionState === 'RUINED',
      },
      updatedAt: nowIso,
    };

    return this.deps.worldRepo.upsertNode(updated);
  }
}
