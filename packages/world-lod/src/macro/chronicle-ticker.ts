import { z } from 'zod';
import {
  CanonicalFactSchema,
  WorldEventSchema,
  type ClockPort,
  type FactionRepository,
  type LlmClient,
  type LockManager,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';
import { deterministicSeedHash } from '../lod/ltree.js';
import {
  DelayedRumorPropagationQueue,
  type RumorPacket,
} from '../mutability/zones-and-rumors.js';

export interface MacroDelta {
  deltaId: string;
  nodeId: string;
  kind:
    | 'REBUILDING_PROGRESS'
    | 'TAX_SHIFT'
    | 'FACTION_MOBILIZATION'
    | 'SCARCITY_SHIFT'
    | 'TERRITORY_FLIP'
    | 'RUIN_DECAY';
  weight: number;
  summary: string;
  occurredAt: string;
}

export interface ForeshadowedChronicleAction {
  actionId: string;
  targetNodeId: string;
  factionId: string;
  actionKind: 'TAX_HIKE' | 'FRONTIER_GARRISON_PUSH' | 'TRADE_EMBARGO';
  warningProse: string;
  foreshadowedAt: string;
  executesAt: string;
  executed: boolean;
}

export interface ChronicleTickReport {
  tickKind: 'DAILY' | 'WEEKLY';
  executedAt: string;
  llmCallsMade: 0;
  nodesEvaluated: number;
  deltasRecorded: MacroDelta[];
  foreshadowedActions: ForeshadowedChronicleAction[];
  deliveredRumors: RumorPacket[];
}

const CatchUpSynthesisSchema = z.object({
  updatedCanonicalSummary: z.string().min(1),
  revisitSensoryChanges: z.string().min(1),
});

export interface LazyCatchUpResult {
  node: WorldNode;
  synthesized: boolean;
  llmCalled: boolean;
  consumedDeltaScore: number;
  revisitSensoryChanges: string | null;
}

export interface MacroChronicleTickerDeps {
  worldRepo: WorldRepository;
  factionRepo: FactionRepository;
  llmClient: LlmClient;
  lockManager: LockManager;
  clock: ClockPort;
  rumorQueue: DelayedRumorPropagationQueue;
  /** Supplies node IDs tracked for macro ticks (decoupled from SQL scan implementation). */
  listManagedNodeIds: () => Promise<string[]>;
}

/**
 * Zero-LLM Macro Chronicle Ticker + Single-Call Lazy Catch-Up Synthesis (D7):
 * - Daily & Weekly ticks execute 100% deterministically with ZERO LlmClient calls.
 * - Major faction shifts enter a 24–72h FORESHADOWED phase emitting advance in-world rumor warnings.
 * - Empty/hibernated nodes accumulate MacroDeltas; only on revisit with score >= threshold does
 *   a single batched Catch-Up LLM call narrate the elapsed history.
 */
export class MacroChronicleTicker {
  private readonly deps: MacroChronicleTickerDeps;
  private readonly pendingDeltasByNode = new Map<string, MacroDelta[]>();
  private readonly foreshadowedQueue: ForeshadowedChronicleAction[] = [];
  private readonly catchUpScoreThreshold: number;
  private seq = 0;

  constructor(deps: MacroChronicleTickerDeps, catchUpScoreThreshold = 5) {
    this.deps = deps;
    this.catchUpScoreThreshold = catchUpScoreThreshold;
  }

  recordMacroDelta(delta: Omit<MacroDelta, 'deltaId' | 'occurredAt'>): MacroDelta {
    const full: MacroDelta = {
      ...delta,
      deltaId: `md_${++this.seq}_${deterministicSeedHash(`${delta.nodeId}:${delta.kind}:${this.deps.clock.nowMs()}`) >>> 0}`,
      occurredAt: this.deps.clock.now().toISOString(),
    };
    const list = this.pendingDeltasByNode.get(delta.nodeId) ?? [];
    list.push(full);
    this.pendingDeltasByNode.set(delta.nodeId, list);
    return full;
  }

  getPendingDeltas(nodeId: string): MacroDelta[] {
    return (this.pendingDeltasByNode.get(nodeId) ?? []).map((d) => structuredClone(d));
  }

  getPendingDeltaScore(nodeId: string): number {
    return (this.pendingDeltasByNode.get(nodeId) ?? []).reduce((sum, d) => sum + d.weight, 0);
  }

  /**
   * Schedules a major faction chronicle action 24–72h in advance and broadcasts warning rumors (D7).
   */
  async scheduleForeshadowedAction(params: {
    targetNodeId: string;
    factionId: string;
    actionKind: ForeshadowedChronicleAction['actionKind'];
    warningProse: string;
    leadTimeHours?: number;
  }): Promise<ForeshadowedChronicleAction> {
    const leadHours = Math.max(24, Math.min(72, params.leadTimeHours ?? 48));
    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const executesAt = new Date(nowMs + leadHours * 3600 * 1000).toISOString();

    const action: ForeshadowedChronicleAction = {
      actionId: `fsh_${++this.seq}_${deterministicSeedHash(`${params.targetNodeId}:${executesAt}`) >>> 0}`,
      targetNodeId: params.targetNodeId,
      factionId: params.factionId,
      actionKind: params.actionKind,
      warningProse: params.warningProse,
      foreshadowedAt: nowIso,
      executesAt,
      executed: false,
    };
    this.foreshadowedQueue.push(action);

    // Emit advance warning rumor immediately along road/trade graph
    const warnEvent = WorldEventSchema.parse({
      id: `evt_warn_${action.actionId}`,
      nodeId: params.targetNodeId,
      eventType: 'CHRONICLE_FORESHADOW_WARNING',
      severity: 3,
      actorIds: [params.factionId],
      witnessIds: ['frontier_scouts'],
      summaryProse: params.warningProse,
      payloadJson: { actionId: action.actionId, executesAt },
      propagatedUpToLevel: 'L2',
      occurredAt: nowIso,
    });
    await this.deps.worldRepo.appendWorldEvent(warnEvent);
    await this.deps.rumorQueue.enqueueFromEvent({ event: warnEvent, carrierSpeedMultiplier: 2.0 });

    return action;
  }

  /**
   * Runs a Daily Macro Ledger Tick (100% deterministic, ZERO LlmClient calls).
   */
  async runDailyTick(): Promise<ChronicleTickReport> {
    const nowMs = this.deps.clock.nowMs();
    const nowIso = this.deps.clock.now().toISOString();
    const nodeIds = await this.deps.listManagedNodeIds();
    const deltasRecorded: MacroDelta[] = [];
    const newForeshadowed: ForeshadowedChronicleAction[] = [];

    // 1. Execute any mature foreshadowed chronicle actions
    for (const action of this.foreshadowedQueue) {
      if (action.executed) continue;
      if (new Date(action.executesAt).getTime() <= nowMs) {
        action.executed = true;
        const delta = this.recordMacroDelta({
          nodeId: action.targetNodeId,
          kind: action.actionKind === 'TAX_HIKE' ? 'TAX_SHIFT' : 'FACTION_MOBILIZATION',
          weight: 6,
          summary: `Foreshadowed chronicle shift materialized: ${action.warningProse}`,
        });
        deltasRecorded.push(delta);
      }
    }

    // 2. Evaluate managed nodes deterministically (slow frontier rebuilding + faction pressure)
    for (const nodeId of nodeIds) {
      const node = await this.deps.worldRepo.getNodeById(nodeId);
      if (!node) continue;

      const integrity =
        typeof node.skeletonJson.structuralIntegrity === 'number'
          ? node.skeletonJson.structuralIntegrity
          : 100;

      // Slow rebuilding in CIVILIZED_FRONTIER damaged/razed settlements
      if (node.mutabilityZone === 'CIVILIZED_FRONTIER' && integrity < 100 && node.lodLevel === 'L4') {
        const nextIntegrity = Math.min(100, integrity + 5);
        await this.deps.worldRepo.upsertNode({
          ...node,
          skeletonJson: {
            ...node.skeletonJson,
            structuralIntegrity: nextIntegrity,
          },
          macroTickVersion: node.macroTickVersion + 1,
          updatedAt: nowIso,
        });
        deltasRecorded.push(
          this.recordMacroDelta({
            nodeId: node.id,
            kind: 'REBUILDING_PROGRESS',
            weight: integrity === 0 ? 5 : 2,
            summary: `Frontier timber-crews repaired ${node.name}'s walls and palisades.`,
          }),
        );
      } else {
        await this.deps.worldRepo.upsertNode({
          ...node,
          macroTickVersion: node.macroTickVersion + 1,
          updatedAt: nowIso,
        });
      }

      // Utility Faction Director: contested frontier territories schedule 48h advance warnings
      const territory = await this.deps.factionRepo.getTerritoryByNode(node.id);
      if (
        territory &&
        territory.contestState === 'CONTESTED' &&
        !this.foreshadowedQueue.some((f) => !f.executed && f.targetNodeId === node.id)
      ) {
        const faction = await this.deps.factionRepo.getFactionById(territory.factionId);
        const scheduled = await this.scheduleForeshadowedAction({
          targetNodeId: node.id,
          factionId: territory.factionId,
          actionKind: 'FRONTIER_GARRISON_PUSH',
          warningProse: `${faction?.name ?? 'The ruling faction'} is marshaling armored carts toward ${node.name} to enforce martial levies.`,
          leadTimeHours: 48,
        });
        newForeshadowed.push(scheduled);
      }
    }

    const deliveredRumors = await this.deps.rumorQueue.processDueRumors();

    return {
      tickKind: 'DAILY',
      executedAt: nowIso,
      llmCallsMade: 0,
      nodesEvaluated: nodeIds.length,
      deltasRecorded,
      foreshadowedActions: newForeshadowed,
      deliveredRumors,
    };
  }

  /**
   * Runs a Weekly Epoch Chronicle Tick (100% deterministic, ZERO LlmClient calls).
   */
  async runWeeklyEpochTick(): Promise<ChronicleTickReport> {
    const daily = await this.runDailyTick();
    return {
      ...daily,
      tickKind: 'WEEKLY',
      llmCallsMade: 0,
    };
  }

  /**
   * Lazy Catch-Up Synthesis on Revisit (D7):
   * - If pending MacroDelta score < threshold => 0 LLM calls.
   * - If pending MacroDelta score >= threshold => 1 single batched LLM call under `catchup:{nodeId}` lock.
   */
  async revisitNodeWithLazyCatchUp(nodeId: string): Promise<LazyCatchUpResult> {
    const preNode = await this.deps.worldRepo.getNodeById(nodeId);
    if (!preNode) throw new Error(`Node "${nodeId}" not found`);

    const score = this.getPendingDeltaScore(nodeId);
    if (score < this.catchUpScoreThreshold) {
      const nowIso = this.deps.clock.now().toISOString();
      const woken: WorldNode = {
        ...preNode,
        lodState: preNode.lodState === 'HIBERNATED' ? 'MATERIALIZED' : preNode.lodState,
        lastVisitedAt: nowIso,
        updatedAt: nowIso,
      };
      await this.deps.worldRepo.upsertNode(woken);
      return {
        node: woken,
        synthesized: false,
        llmCalled: false,
        consumedDeltaScore: 0,
        revisitSensoryChanges: null,
      };
    }

    return this.deps.lockManager.withLock(`catchup:${nodeId}`, 15_000, async () => {
      const node = await this.deps.worldRepo.getNodeById(nodeId);
      if (!node) throw new Error(`Node "${nodeId}" vanished during catch-up lock`);

      const deltas = this.pendingDeltasByNode.get(nodeId) ?? [];
      const currentScore = deltas.reduce((s, d) => s + d.weight, 0);
      if (currentScore < this.catchUpScoreThreshold) {
        return {
          node,
          synthesized: false,
          llmCalled: false,
          consumedDeltaScore: 0,
          revisitSensoryChanges: null,
        };
      }

      const oldSummary =
        typeof node.skinJson.canonicalSummary === 'string'
          ? node.skinJson.canonicalSummary
          : node.name;

      const response = await this.deps.llmClient.completeJson(
        {
          tier: 'FAST_WORKHORSE',
          purpose: 'LAZY_CATCHUP_SYNTHESIS',
          systemSegments: [
            {
              cacheKey: 'lazy_catchup_v1',
              ttl: '1h',
              content:
                'Fold chronological off-screen MacroDeltas into an updated concise Dark Fantasy canonicalSummary (<= 150 words) and 1-2 sentences of visible changes upon player revisit. Output ZERO raw numbers.',
            },
          ],
          userPayload: JSON.stringify({
            nodeName: node.name,
            oldSummary,
            deltas: deltas.map((d) => ({ kind: d.kind, summary: d.summary, occurredAt: d.occurredAt })),
          }),
          temperature: 0.5,
          thinkingBudget: 0,
        },
        CatchUpSynthesisSchema,
      );

      const nowIso = this.deps.clock.now().toISOString();
      const updatedNode: WorldNode = {
        ...node,
        lodState: 'MATERIALIZED',
        skinJson: {
          ...node.skinJson,
          canonicalSummary: response.data.updatedCanonicalSummary,
          lastRevisitChangeProse: response.data.revisitSensoryChanges,
        },
        lastVisitedAt: nowIso,
        updatedAt: nowIso,
      };

      await this.deps.worldRepo.upsertNode(updatedNode);
      await this.deps.worldRepo.appendCanonicalFact(
        CanonicalFactSchema.parse({
          id: `fact_catchup_${node.id}_${this.deps.clock.nowMs()}`,
          scopeNodeId: node.id,
          factKey: 'recent_revisit_shift',
          factStatement: response.data.revisitSensoryChanges,
          salience: 70,
          isPublicKnowledge: true,
          sourceEventId: null,
          validFrom: nowIso,
          validTo: null,
          createdAt: nowIso,
        }),
      );

      this.pendingDeltasByNode.delete(nodeId);

      return {
        node: updatedNode,
        synthesized: true,
        llmCalled: true,
        consumedDeltaScore: currentScore,
        revisitSensoryChanges: response.data.revisitSensoryChanges,
      };
    });
  }
}
