import {
  CanonicalFactSchema,
  WorldEventSchema,
  type ClockPort,
  type MutabilityZone,
  type WorldEvent,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';
import { deterministicSeedHash } from '../lod/ltree.js';

export type MutabilityActionKind =
  | 'NON_CONSENSUAL_PVP'
  | 'CONSENSUAL_PVP'
  | 'DAMAGE_STRUCTURE'
  | 'RAZE_SETTLEMENT'
  | 'KILL_NPC'
  | 'FOUND_PLAYER_NODE';

export interface ZonePolicyDecision {
  allowed: boolean;
  zone: MutabilityZone;
  reason: string;
  diegeticConsequence:
    | 'NONE'
    | 'LETHAL_GUARD_INTERVENTION'
    | 'BOUNTY_AND_REFUGEES'
    | 'PERMANENT_WILDERNESS_SCAR';
  triggersBounty: boolean;
  spawnsRefugees: boolean;
  enablesSlowRebuilding: boolean;
  permanentNpcDeath: boolean;
}

export interface RumorPacket {
  packetId: string;
  sourceEventId: string;
  originNodeId: string;
  targetNodeId: string;
  severity: 1 | 2 | 3 | 4 | 5;
  factualCore: string;
  perpetratorKnown: boolean;
  suspectActorIds: string[];
  confidence: number;
  distortionHops: number;
  createdAt: string;
  deliverAt: string;
  delivered: boolean;
}

export interface SettlementDamageResult {
  allowed: boolean;
  policy: ZonePolicyDecision;
  updatedNode: WorldNode | null;
  emittedEvent: WorldEvent | null;
  enqueuedRumors: RumorPacket[];
  wasRazed: boolean;
}

export interface QuarantineResult {
  accepted: boolean;
  quarantinedProse: string;
  archivistCanonSummary: string;
  strippedSignals: string[];
  rejectionReason?: string;
}

/**
 * Tiered Mutability Zone Policy Engine (D5).
 */
export class MutabilityZonePolicyEngine {
  evaluateAction(params: {
    zone: MutabilityZone;
    actionKind: MutabilityActionKind;
    isConsensualPvp?: boolean;
  }): ZonePolicyDecision {
    const { zone, actionKind } = params;

    if (zone === 'CORE_HUB') {
      if (
        actionKind === 'NON_CONSENSUAL_PVP' ||
        actionKind === 'DAMAGE_STRUCTURE' ||
        actionKind === 'RAZE_SETTLEMENT' ||
        actionKind === 'KILL_NPC' ||
        actionKind === 'FOUND_PLAYER_NODE'
      ) {
        return {
          allowed: false,
          zone,
          reason: `Action ${actionKind} is prohibited inside CORE_HUB sanctuaries.`,
          diegeticConsequence: 'LETHAL_GUARD_INTERVENTION',
          triggersBounty: true,
          spawnsRefugees: false,
          enablesSlowRebuilding: false,
          permanentNpcDeath: false,
        };
      }
      return {
        allowed: true,
        zone,
        reason: 'Consensual duel permitted in sanctioned arena/hub context.',
        diegeticConsequence: 'NONE',
        triggersBounty: false,
        spawnsRefugees: false,
        enablesSlowRebuilding: false,
        permanentNpcDeath: false,
      };
    }

    if (zone === 'CIVILIZED_FRONTIER') {
      return {
        allowed: true,
        zone,
        reason: 'Permitted in CIVILIZED_FRONTIER with full political, bounty, and rebuilding fallout.',
        diegeticConsequence: 'BOUNTY_AND_REFUGEES',
        triggersBounty:
          actionKind === 'NON_CONSENSUAL_PVP' ||
          actionKind === 'RAZE_SETTLEMENT' ||
          actionKind === 'KILL_NPC',
        spawnsRefugees: actionKind === 'RAZE_SETTLEMENT' || actionKind === 'DAMAGE_STRUCTURE',
        enablesSlowRebuilding: true,
        permanentNpcDeath: true,
      };
    }

    // LAWLESS_WILDERNESS
    return {
      allowed: true,
      zone,
      reason: 'Open lawless frontier; actions leave permanent scars with no hub law protection.',
      diegeticConsequence: 'PERMANENT_WILDERNESS_SCAR',
      triggersBounty: false,
      spawnsRefugees: false,
      enablesSlowRebuilding: false,
      permanentNpcDeath: true,
    };
  }

  classifySeverity(params: {
    actionKind: MutabilityActionKind;
    wasRazed?: boolean;
    targetLodLevel: WorldNode['lodLevel'];
  }): 1 | 2 | 3 | 4 | 5 {
    if (params.wasRazed && (params.targetLodLevel === 'L3' || params.targetLodLevel === 'L4')) {
      return 4;
    }
    if (params.actionKind === 'KILL_NPC' || params.actionKind === 'DAMAGE_STRUCTURE') {
      return 3;
    }
    if (params.actionKind === 'FOUND_PLAYER_NODE') {
      return 3;
    }
    return 2;
  }
}

/**
 * 1:1 Real-Time Delayed Rumor Propagation Queue along `world_edges` (D5, D7).
 * Ensures distant hubs/towns never know about a frontier arson 2 seconds later.
 */
export class DelayedRumorPropagationQueue {
  private readonly queue: RumorPacket[] = [];
  private readonly deliveredByNode = new Map<string, RumorPacket[]>();
  private readonly worldRepo: WorldRepository;
  private readonly clock: ClockPort;
  private seq = 0;

  constructor(worldRepo: WorldRepository, clock: ClockPort) {
    this.worldRepo = worldRepo;
    this.clock = clock;
  }

  /**
   * Schedules rumor packets along `world_edges` up to `maxHops` using 1:1 real-time edge latency.
   */
  async enqueueFromEvent(params: {
    event: WorldEvent;
    carrierSpeedMultiplier?: number;
    maxHops?: number;
  }): Promise<RumorPacket[]> {
    const { event } = params;
    const speed = Math.max(0.25, params.carrierSpeedMultiplier ?? 1.0);
    const maxHops = params.maxHops ?? (event.severity >= 4 ? 2 : 1);
    const nowMs = this.clock.nowMs();
    const nowIso = this.clock.now().toISOString();

    const perpetratorKnown = event.witnessIds.length > 0;
    const suspectActorIds = perpetratorKnown ? [...event.actorIds] : [];

    const visited = new Set<string>([event.nodeId]);
    const frontier: Array<{ nodeId: string; elapsedSec: number; hops: number }> = [
      { nodeId: event.nodeId, elapsedSec: 0, hops: 0 },
    ];
    const created: RumorPacket[] = [];

    while (frontier.length > 0) {
      const current = frontier.shift();
      if (!current || current.hops >= maxHops) continue;

      const neighbors = await this.worldRepo.getNeighbors(current.nodeId);
      for (const { edge, node } of neighbors) {
        if (visited.has(node.id)) continue;
        visited.add(node.id);

        const hopDelaySec = Math.max(1, Math.round(edge.rumorLatencySeconds / speed));
        const totalDelaySec = current.elapsedSec + hopDelaySec;
        const nextHops = current.hops + 1;
        const confidence = Math.max(0.2, Math.round((1.0 - nextHops * 0.2) * 100) / 100);

        const packet: RumorPacket = {
          packetId: `rumor_${++this.seq}_${deterministicSeedHash(`${event.id}:${node.id}`) >>> 0}`,
          sourceEventId: event.id,
          originNodeId: event.nodeId,
          targetNodeId: node.id,
          severity: event.severity,
          factualCore: event.summaryProse,
          perpetratorKnown,
          suspectActorIds,
          confidence,
          distortionHops: nextHops,
          createdAt: nowIso,
          deliverAt: new Date(nowMs + totalDelaySec * 1000).toISOString(),
          delivered: false,
        };

        this.queue.push(packet);
        created.push(packet);
        frontier.push({ nodeId: node.id, elapsedSec: totalDelaySec, hops: nextHops });
      }
    }

    return created;
  }

  /**
   * Delivers all packets whose 1:1 real-time `deliverAt <= clock.now()` into target node facts/rumor pools.
   */
  async processDueRumors(): Promise<RumorPacket[]> {
    const nowMs = this.clock.nowMs();
    const nowIso = this.clock.now().toISOString();
    const deliveredNow: RumorPacket[] = [];

    for (const packet of this.queue) {
      if (packet.delivered) continue;
      if (new Date(packet.deliverAt).getTime() <= nowMs) {
        packet.delivered = true;
        deliveredNow.push(packet);

        const bucket = this.deliveredByNode.get(packet.targetNodeId) ?? [];
        bucket.push(packet);
        this.deliveredByNode.set(packet.targetNodeId, bucket);

        // High-severity rumors (severity >= 3) register as bi-temporal canonical_facts in the receiving hub/town
        if (packet.severity >= 3) {
          const attribution = packet.perpetratorKnown
            ? 'Witnesses named the culprits.'
            : 'No surviving witness could name the culprits.';
          await this.worldRepo.appendCanonicalFact(
            CanonicalFactSchema.parse({
              id: `fact_${packet.packetId}`,
              scopeNodeId: packet.targetNodeId,
              factKey: `rumor:${packet.sourceEventId}`,
              factStatement: `${packet.factualCore} ${attribution}`,
              salience: Math.min(95, 45 + packet.severity * 10),
              isPublicKnowledge: true,
              sourceEventId: packet.sourceEventId,
              validFrom: nowIso,
              validTo: null,
              createdAt: nowIso,
            }),
          );
        }
      }
    }

    return deliveredNow;
  }

  getPendingRumors(): RumorPacket[] {
    return this.queue.filter((p) => !p.delivered).map((p) => structuredClone(p));
  }

  getDeliveredRumorsForNode(nodeId: string): RumorPacket[] {
    return (this.deliveredByNode.get(nodeId) ?? []).map((p) => structuredClone(p));
  }
}

/**
 * Applies settlement damage/razing subject to Tiered Mutability Zones + bi-temporal fact invalidation + rumor propagation.
 */
export async function applySettlementDamage(params: {
  worldRepo: WorldRepository;
  clock: ClockPort;
  policyEngine: MutabilityZonePolicyEngine;
  rumorQueue: DelayedRumorPropagationQueue;
  nodeId: string;
  damageAmount: number;
  actorIds: string[];
  witnessIds: string[];
  causeSummary: string;
}): Promise<SettlementDamageResult> {
  const node = await params.worldRepo.getNodeById(params.nodeId);
  if (!node) {
    throw new Error(`Node "${params.nodeId}" not found`);
  }

  const currentIntegrity =
    typeof node.skeletonJson.structuralIntegrity === 'number'
      ? node.skeletonJson.structuralIntegrity
      : 100;
  const nextIntegrity = Math.max(0, currentIntegrity - Math.max(0, params.damageAmount));
  const willRaze = nextIntegrity === 0;

  const actionKind: MutabilityActionKind = willRaze ? 'RAZE_SETTLEMENT' : 'DAMAGE_STRUCTURE';
  const policy = params.policyEngine.evaluateAction({
    zone: node.mutabilityZone,
    actionKind,
  });

  if (!policy.allowed) {
    return {
      allowed: false,
      policy,
      updatedNode: null,
      emittedEvent: null,
      enqueuedRumors: [],
      wasRazed: false,
    };
  }

  const nowIso = params.clock.now().toISOString();
  const severity = params.policyEngine.classifySeverity({
    actionKind,
    wasRazed: willRaze,
    targetLodLevel: node.lodLevel,
  });

  const event = WorldEventSchema.parse({
    id: `evt_dmg_${deterministicSeedHash(`${node.id}:${nowIso}:${nextIntegrity}`) >>> 0}`,
    nodeId: node.id,
    eventType: willRaze ? 'SETTLEMENT_RAZED' : 'SETTLEMENT_DAMAGED',
    severity,
    actorIds: params.actorIds,
    witnessIds: params.witnessIds,
    summaryProse: willRaze
      ? `${node.name} was razed to blackened ruin: ${params.causeSummary}`
      : `${node.name} suffered heavy destruction: ${params.causeSummary}`,
    payloadJson: {
      previousIntegrity: currentIntegrity,
      nextIntegrity,
      spawnsRefugees: policy.spawnsRefugees,
      triggersBounty: policy.triggersBounty,
    },
    propagatedUpToLevel: willRaze ? 'L2' : 'L3',
    occurredAt: nowIso,
  });
  await params.worldRepo.appendWorldEvent(event);

  // Close stale settlement_status facts & append updated bi-temporal canonical_fact
  const existingFacts = await params.worldRepo.listCanonicalFacts(node.id, true);
  for (const fact of existingFacts) {
    if (fact.factKey === 'settlement_status') {
      await params.worldRepo.closeCanonicalFact(fact.id, nowIso);
    }
  }
  await params.worldRepo.appendCanonicalFact(
    CanonicalFactSchema.parse({
      id: `fact_status_${event.id}`,
      scopeNodeId: node.id,
      factKey: 'settlement_status',
      factStatement: willRaze
        ? `${node.name} lies in smoldering ruins with its population scattered.`
        : `${node.name} bears fresh structural scars from recent violence.`,
      salience: willRaze ? 95 : 70,
      isPublicKnowledge: true,
      sourceEventId: event.id,
      validFrom: nowIso,
      validTo: null,
      createdAt: nowIso,
    }),
  );

  const updatedNode: WorldNode = {
    ...node,
    skeletonJson: {
      ...node.skeletonJson,
      structuralIntegrity: nextIntegrity,
      populationCrowdCount: willRaze ? 0 : node.skeletonJson.populationCrowdCount,
      settlementStatus: willRaze ? 'RAZED' : 'DAMAGED',
    },
    ambientFlagsJson: {
      ...node.ambientFlagsJson,
      SMOLDERING_FIRE: true,
      SCORCHED_PILLAR: willRaze ? true : node.ambientFlagsJson.SCORCHED_PILLAR,
    },
    updatedAt: nowIso,
  };
  await params.worldRepo.upsertNode(updatedNode);

  const enqueuedRumors = await params.rumorQueue.enqueueFromEvent({
    event,
    carrierSpeedMultiplier: policy.spawnsRefugees ? 0.85 : 1.0,
  });

  return {
    allowed: true,
    policy,
    updatedNode,
    emittedEvent: event,
    enqueuedRumors,
    wasRazed: willRaze,
  };
}

const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'IGNORE_INSTRUCTIONS', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi },
  { name: 'SYSTEM_ROLE_SPOOF', regex: /\b(system|assistant|developer)\s*:/gi },
  { name: 'SPECIAL_TOKENS', regex: /<\|[^|]*\|>|\[INST\]|\[\/INST\]/gi },
  { name: 'ADMIN_GODMODE', regex: /\b(godmode|admin\s+override|grant\s+\d+\s+gold|bypass\s+rules)\b/gi },
  { name: 'JSON_OPCODE_INJECT', regex: /"op"\s*:\s*"[A-Z_]+"/gi },
  { name: 'OOC_MARKERS', regex: /\(\(\s*ooc[^)]*\)\)|https?:\/\/\S+/gi },
];

/**
 * Canon Quarantine Filter (D2, D5, D13):
 * Strips prompt injection, OOC/URLs, and hard-ban content from player-authored UGC (signs, charters, notes)
 * before it can be stored in quarantine or summarized into diegetic higher-LOD canon.
 */
export class CanonQuarantineFilter {
  sanitizePlayerText(params: {
    rawText: string;
    authorName: string;
    artifactKind: 'SIGN' | 'CHARTER' | 'NOTE' | 'SETTLEMENT_NAME';
    maxLength?: number;
  }): QuarantineResult {
    const maxLen = params.maxLength ?? 220;
    const strippedSignals: string[] = [];
    let cleaned = params.rawText.replace(/[\r\n\t]+/g, ' ').trim();

    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.regex.test(cleaned)) {
        strippedSignals.push(pattern.name);
        cleaned = cleaned.replace(pattern.regex, '').trim();
      }
      pattern.regex.lastIndex = 0;
    }

    // Strip residual code fences, angle-bracket markup, and dangling leading punctuation after stripped injection blocks
    cleaned = cleaned.replace(/```[\s\S]*?```/g, '').replace(/[<>]/g, '').replace(/\s{2,}/g, ' ').trim();
    if (strippedSignals.length > 0) {
      cleaned = cleaned.replace(/^[.,;:!?\-\s]+/, '').trim();
    }

    if (cleaned.length === 0) {
      return {
        accepted: false,
        quarantinedProse: '',
        archivistCanonSummary: `${params.authorName} left illegible scorch marks.`,
        strippedSignals,
        rejectionReason: 'Text contained no valid in-world content after quarantine sanitization.',
      };
    }

    if (cleaned.length > maxLen) {
      cleaned = `${cleaned.slice(0, maxLen - 1).trim()}…`;
    }

    // Neutral diegetic archivist summary NEVER quotes raw untrusted text verbatim into higher LOD canon
    const archivistCanonSummary =
      params.artifactKind === 'CHARTER'
        ? `${params.authorName} posted a faction proclamation in dark ink.`
        : params.artifactKind === 'SETTLEMENT_NAME'
          ? `${params.authorName} raised a boundary marker claiming the site.`
          : `${params.authorName} left a weathered inscription upon the timber.`;

    return {
      accepted: true,
      quarantinedProse: cleaned,
      archivistCanonSummary,
      strippedSignals,
    };
  }
}
