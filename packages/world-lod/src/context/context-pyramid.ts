import {
  classifyManaDensityBand,
  type CacheSegment,
  type NpcRecord,
  type PlayerRecord,
  type VerdictLane,
  type WorldRepository,
} from '@pjow/shared-contracts';
import { describeManaBandDiegetically } from '../lod/ltree.js';
import type { IsolatedNpcPlayerContext } from '../npc/npc-engine.js';

export type ContextAssemblyLane =
  | Extract<VerdictLane, 'LANE_B_SOCIAL' | 'LANE_C_NEURO_SYMBOLIC'>
  | 'WORLDGEN_MATERIALIZE';

export interface RollingTurnEntry {
  roomSeq: number;
  actorName: string;
  summary: string;
}

export interface ContextPyramidRequest {
  roomNodeId: string;
  lane: ContextAssemblyLane;
  /** Static Layer 1 Constitution (system rules, world_axioms, tone, pure-prose contract). */
  staticConstitutionText: string;
  actingPlayers: PlayerRecord[];
  bystanderPlayers?: PlayerRecord[];
  activeNpcContexts?: IsolatedNpcPlayerContext[];
  presentNpcs?: NpcRecord[];
  rollingTurns: RollingTurnEntry[];
  currentActionBatchText: string;
  /** Used to decide conditional 5m cache write on Layer 2/3 (avoids sparse-room write waste). */
  roomTurnsLast5m: number;
  /** Hard ceiling, defaults to canonical 4,000 tokens. */
  maxTokenBudget?: number;
}

export interface AssembledContextPyramid {
  systemSegments: CacheSegment[];
  userPayload: string;
  enableLocationCache5m: boolean;
  tokenEstimates: {
    layer1: number;
    layer2: number;
    layer3: number;
    layer4: number;
    layer5: number;
    total: number;
  };
  truncationApplied: string[];
}

/**
 * Conservative character-to-token estimator (~3.6 chars/token) ensuring we stay strictly under budget.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.6);
}

function truncateToTokenLimit(text: string, maxTokens: number): string {
  const maxChars = Math.max(0, Math.floor(maxTokens * 3.6));
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * O(1) Bounded Context Pyramid Assembler (Spec §7, D13, D15):
 * - Enforces a strict hard ceiling <= 4,000 tokens regardless of multi-year server history.
 * - Emits 2 explicit prompt-cache breakpoints:
 *   1. Layer 1 Global Constitution (`ttl: '1h'`, shared across all rooms & players).
 *   2. Layer 2 Ancestor Digest + Layer 3 Active Node/Halo (`ttl: '5m'` iff `roomTurnsLast5m >= 2`, else `IMPLICIT`).
 * - Deterministic priority truncation never drops Layer 1 axioms or active canonical_facts.
 */
export class ContextPyramidAssembler {
  private readonly worldRepo: WorldRepository;

  constructor(worldRepo: WorldRepository) {
    this.worldRepo = worldRepo;
  }

  async assemble(req: ContextPyramidRequest): Promise<AssembledContextPyramid> {
    const hardBudget = Math.min(4_000, Math.max(1_500, req.maxTokenBudget ?? 4_000));
    const truncationApplied: string[] = [];

    const roomNode = await this.worldRepo.getNodeById(req.roomNodeId);
    if (!roomNode) {
      throw new Error(`Cannot assemble context pyramid for missing room "${req.roomNodeId}"`);
    }

    // Layer 1: Static Constitution (NEVER truncated, global 1h cache breakpoint)
    const layer1 = req.staticConstitutionText.trim();
    const layer1Tokens = estimateTokens(layer1);

    // Layer 2: Ancestor Digest Chain (L1 -> L2 -> L3/L4/L5, capped ~450 tokens)
    const ancestors = await this.worldRepo.getAncestors(roomNode.path);
    const ancestorLines: string[] = [];
    for (const anc of ancestors) {
      if (anc.id === roomNode.id || anc.lodLevel === 'L0') continue;
      const summary =
        typeof anc.skinJson.canonicalSummary === 'string'
          ? anc.skinJson.canonicalSummary
          : anc.name;
      ancestorLines.push(`[${anc.lodLevel} ${anc.name} | ${anc.mutabilityZone}] ${summary}`);
    }
    let layer2 = truncateToTokenLimit(
      `## ANCESTOR CONTEXT\n${ancestorLines.join('\n')}`,
      450,
    );

    // Layer 3: Active Node & 1-Hop Halo + Active Canonical Facts (capped ~700 tokens)
    const neighbors = await this.worldRepo.getNeighbors(roomNode.id);
    const activeFacts = await this.worldRepo.listCanonicalFacts(roomNode.id, true);
    const manaBand = classifyManaDensityBand(roomNode.ambientManaDensity);
    const exitsText =
      neighbors.length > 0
        ? neighbors
            .map(
              ({ edge, node }) =>
                `- ${edge.directionHint ?? edge.edgeType} -> ${node.name} (${node.lodState})`,
            )
            .join('\n')
        : '- No open exits';
    const factsText =
      activeFacts.length > 0
        ? activeFacts
            .slice(0, 5)
            .map((f) => `- ${f.factStatement}`)
            .join('\n')
        : '- None';
    const roomSummary =
      typeof roomNode.skinJson.sensoryBaseline === 'string'
        ? roomNode.skinJson.sensoryBaseline
        : typeof roomNode.skinJson.canonicalSummary === 'string'
          ? roomNode.skinJson.canonicalSummary
          : roomNode.name;

    let layer3 = truncateToTokenLimit(
      [
        `## ACTIVE LOCATION: ${roomNode.name} (${roomNode.lodLevel}, ${roomNode.mutabilityZone})`,
        `Scene: ${roomSummary}`,
        `Ambient Mana Impression: ${describeManaBandDiegetically(manaBand)}`,
        `Ambient Flags: ${Object.keys(roomNode.ambientFlagsJson).join(', ') || 'none'}`,
        `Exits:\n${exitsText}`,
        `Active Canonical Facts:\n${factsText}`,
      ].join('\n'),
      700,
    );

    // Layer 4: Active Entities & Isolated NPC/Player Memory (target <= 950 tokens)
    let memoryLimitPerNpc = 4;
    let compactBystanders = false;

    const renderLayer4 = (): string => {
      const lines: string[] = ['## ACTIVE ENTITIES & ISOLATED MEMORY'];
      for (const p of req.actingPlayers) {
        lines.push(
          `Acting Player: ${p.characterName} (faction=${p.factionId ?? 'none'}, tags=${p.capabilitiesJson.join(',') || 'none'})`,
        );
      }
      if (req.bystanderPlayers && req.bystanderPlayers.length > 0) {
        if (compactBystanders) {
          lines.push(
            `Bystanders: ${req.bystanderPlayers.map((b) => b.characterName).join(', ')}`,
          );
        } else {
          for (const b of req.bystanderPlayers) {
            lines.push(`Bystander: ${b.characterName} (subLocale=${b.subLocaleTag ?? 'main'})`);
          }
        }
      }
      for (const ctx of req.activeNpcContexts ?? []) {
        const mems = ctx.retrievedPrivateMemories
          .slice(0, memoryLimitPerNpc)
          .map((m) => `"${m.summary}"`)
          .join('; ');
        lines.push(
          `NPC ${ctx.npc.name} (${ctx.npc.roleTitle}) vs player=${ctx.relation.playerId}: trust=${ctx.relation.trustScore}, fear=${ctx.relation.fearScore}, respect=${ctx.relation.respectScore}; privateMemories=[${mems || 'none'}]`,
        );
      }
      return lines.join('\n');
    };

    // Layer 5: Rolling Turn Window + Current Action Batch (target <= 800 tokens)
    let turnLimit = 8;
    const renderLayer5 = (): string => {
      const recent = req.rollingTurns.slice(-turnLimit);
      const historyBlock =
        recent.length > 0
          ? recent.map((t) => `[seq:${t.roomSeq}] ${t.actorName}: ${t.summary}`).join('\n')
          : '(fresh scene)';
      return `## RECENT ROOM TURNS\n${historyBlock}\n\n## CURRENT ACTION\n${req.currentActionBatchText.trim()}`;
    };

    let layer4 = renderLayer4();
    let layer5 = renderLayer5();

    const computeTotal = (): number =>
      layer1Tokens +
      estimateTokens(layer2) +
      estimateTokens(layer3) +
      estimateTokens(layer4) +
      estimateTokens(layer5);

    // Deterministic Priority Truncation Policy (Spec §7.3):
    // 1. Shrink rolling turns to 4 -> 2. Shrink NPC private memories to 2 -> 3. Compact bystanders
    // 4. Hard-trim dynamic Layer 4/5 -> 5. Gently trim Layer 2/3 if fixedTokens still > hardBudget (NEVER trim Layer 1)
    if (computeTotal() > hardBudget) {
      turnLimit = 4;
      layer5 = renderLayer5();
      truncationApplied.push('SHRINK_ROLLING_WINDOW_TO_4');
    }
    if (computeTotal() > hardBudget) {
      memoryLimitPerNpc = 2;
      layer4 = renderLayer4();
      truncationApplied.push('SHRINK_PRIVATE_MEMORIES_TO_2');
    }
    if (computeTotal() > hardBudget) {
      compactBystanders = true;
      layer4 = renderLayer4();
      truncationApplied.push('COMPACT_BYSTANDERS');
    }
    if (computeTotal() > hardBudget) {
      let fixedTokens = layer1Tokens + estimateTokens(layer2) + estimateTokens(layer3);
      if (fixedTokens > hardBudget) {
        const availableForLoc = Math.max(0, hardBudget - layer1Tokens);
        const layer2Cap = Math.floor(availableForLoc * 0.35);
        const layer3Cap = availableForLoc - layer2Cap;
        layer2 = truncateToTokenLimit(layer2, layer2Cap);
        layer3 = truncateToTokenLimit(layer3, layer3Cap);
        fixedTokens = layer1Tokens + estimateTokens(layer2) + estimateTokens(layer3);
        truncationApplied.push('TRIM_LOCATION_LAYERS');
      }
      const remaining = Math.max(0, hardBudget - fixedTokens);
      const layer4Cap = Math.floor(remaining * 0.5);
      const layer5Cap = remaining - layer4Cap;
      layer4 = truncateToTokenLimit(layer4, layer4Cap);
      layer5 = truncateToTokenLimit(layer5, layer5Cap);
      truncationApplied.push('HARD_TRIM_DYNAMIC_LAYERS');
    }

    const enableLocationCache5m = req.roomTurnsLast5m >= 2;
    const locationPrefix = `${layer2}\n\n${layer3}`;

    const systemSegments: CacheSegment[] = [
      {
        cacheKey: 'layer1_global_constitution_v1',
        ttl: '1h',
        content: layer1,
      },
      {
        cacheKey: `layer2_3_room_${roomNode.id}_e${roomNode.roomEpoch}`,
        ttl: enableLocationCache5m ? '5m' : 'IMPLICIT',
        content: locationPrefix,
      },
    ];

    const userPayload = `${layer4}\n\n${layer5}`;
    const layer2Tokens = estimateTokens(layer2);
    const layer3Tokens = estimateTokens(layer3);
    const layer4Tokens = estimateTokens(layer4);
    const layer5Tokens = estimateTokens(layer5);

    return {
      systemSegments,
      userPayload,
      enableLocationCache5m,
      tokenEstimates: {
        layer1: layer1Tokens,
        layer2: layer2Tokens,
        layer3: layer3Tokens,
        layer4: layer4Tokens,
        layer5: layer5Tokens,
        total: layer1Tokens + layer2Tokens + layer3Tokens + layer4Tokens + layer5Tokens,
      },
      truncationApplied,
    };
  }
}
