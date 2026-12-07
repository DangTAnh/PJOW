import { z } from 'zod';
import {
  DEPTH_TO_LOD_LEVEL,
  LOD_LEVEL_TO_DEPTH,
  NpcRecordSchema,
  WorldEdgeSchema,
  WorldNodeSchema,
  classifyManaDensityBand,
  type ClockPort,
  type FactionRepository,
  type LlmClient,
  type LockManager,
  type LodDepth,
  type ManaDensityBand,
  type MutabilityZone,
  type NpcRecord,
  type NpcRepository,
  type WorldEdge,
  type WorldNode,
  type WorldRepository,
} from '@pjow/shared-contracts';
import {
  computeAmbientManaDensity,
  deterministicSeedHash,
  joinLtreePath,
  seededUnitFloat,
  slugToLtreeLabel,
} from './ltree.js';

const DARK_FANTASY_TWIST_TABLE = [
  'tax_collector_vanished',
  'blighted_wellwater',
  'bone_ash_smuggling_ring',
  'debt_indentured_militia',
  'secret_heretic_shrine',
  'collapsed_sunken_aqueduct',
  'corpse_toll_at_bridge',
  'rival_heirs_feud',
  'mana_leeching_iron_vein',
  'quarantined_plague_cellar',
] as const;

export interface AncestorConstraintEnvelope {
  targetNodeId: string;
  targetPath: string;
  mutabilityZone: MutabilityZone;
  hardInvariants: {
    worldTone: 'GRITTY_DARK_FANTASY_M';
    biome: string;
    climate: string;
    currency: string;
    countryLaws: string[];
    phonemeStyle: string;
    ambientManaBand: ManaDensityBand;
  };
  currentMacroSnapshot: {
    controllingFactionId: string | null;
    warStatus: string;
    contestState: string;
    activeRegionalFacts: string[];
  };
  sharedEdges: Array<{
    edgeId: string;
    edgeType: string;
    directionHint: string | null;
    targetNodeId: string;
    targetName: string;
    contractJson: Record<string, unknown>;
  }>;
  neighborHalo1Hop: Array<{
    nodeId: string;
    name: string;
    lodState: string;
    oneLineCanon: string;
  }>;
  forbiddenNamesAndTropes: string[];
  assignedTwists: string[];
}

const ProposedStubSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  summary: z.string().min(1),
  tags: z.array(z.string().min(1)).max(5).default([]),
});

export const StructuredRoomPropSchema = z.object({
  propId: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(z.string().min(1)).default([]),
});
export type StructuredRoomProp = z.infer<typeof StructuredRoomPropSchema>;

const BatchedRoomSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  sensoryBaseline: z.string().min(1),
  visibleProps: z.array(z.string().min(1)).default([]),
  props: z.array(StructuredRoomPropSchema).default([]),
  canonicalSummary: z.string().min(1),
  connectsToSlugs: z.array(z.string().min(1)).default([]),
});

const BatchedNpcStubSchema = z.object({
  name: z.string().min(1),
  roleTitle: z.string().min(1),
  roomSlug: z.string().min(1).optional(),
  stubTags: z.array(z.string().min(1)).min(1).max(4),
});

export const MaterializedSkinPayloadSchema = z.object({
  name: z.string().min(1),
  epithet: z.string().default(''),
  architectureMotif: z.string().min(1),
  sensoryBaseline: z.string().min(1),
  localHistoryBrief: z.string().min(1),
  canonicalSummary: z.string().min(1),
  deviationsFromParent: z
    .array(
      z.object({
        parentNorm: z.string().min(1),
        localOverride: z.string().min(1),
        concealmentMethod: z.string().min(1),
      }),
    )
    .default([]),
  proposedStubs: z.array(ProposedStubSchema).default([]),
  /** Populated ONLY during batched L5 POI + L6 Rooms materialization */
  batchedRooms: z.array(BatchedRoomSchema).default([]),
  npcStubs: z.array(BatchedNpcStubSchema).default([]),
});
export type MaterializedSkinPayload = z.infer<typeof MaterializedSkinPayloadSchema>;

export interface MaterializeResult {
  node: WorldNode;
  constraintEnvelope: AncestorConstraintEnvelope;
  createdChildren: WorldNode[];
  createdEdges: WorldEdge[];
  createdNpcs: NpcRecord[];
  wasNewlyMaterialized: boolean;
}

export interface LazyLodMaterializerDeps {
  worldRepo: WorldRepository;
  npcRepo: NpcRepository;
  factionRepo: FactionRepository;
  llmClient: LlmClient;
  lockManager: LockManager;
  clock: ClockPort;
}

export interface HorizontalUnlockDecision {
  unlocked: boolean;
  reason: string;
  densityPerRegion: number;
  requiredDensityPerRegion: number;
}

export interface BossLairInstance {
  instanceId: string;
  templateNodeId: string;
  partyId: string;
  partyPlayerIds: string[];
  instancedNode: WorldNode;
  createdAt: string;
}

function readString(record: Record<string, unknown>, key: string, fallback: string): string {
  const val = record[key];
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const val = record[key];
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

function inferPropTags(propId: string): string[] {
  const lower = propId.toLowerCase();
  const tags = new Set<string>();
  if (/(lantern|oil|lamp|pitch|tallow)/.test(lower)) {
    tags.add('flammable');
    tags.add('oil_soaked');
    tags.add('fragile');
  }
  if (/(hearth|brazier|kiln|flue|fire|ember|torch|furnace)/.test(lower)) {
    tags.add('ignition');
    tags.add('hot');
  }
  if (/(iron|steel|grate|chain|shovel|metal|anvil)/.test(lower)) {
    tags.add('metallic');
  }
  if (/(wood|timber|oak|pine|cart|table|chair|door|hatch|cask|crate|peat|straw)/.test(lower)) {
    tags.add('wood');
    tags.add('flammable');
  }
  if (/(stone|brick|altar|pillar|wall|basalt)/.test(lower)) {
    tags.add('stone');
    tags.add('solid');
  }
  if (tags.size === 0) {
    tags.add('solid');
  }
  return Array.from(tags);
}

function buildStructuredProps(
  explicitProps: StructuredRoomProp[],
  visibleProps: string[],
): { props: StructuredRoomProp[]; visibleProps: string[] } {
  const byId = new Map<string, StructuredRoomProp>();
  for (const prop of explicitProps) {
    byId.set(prop.propId, {
      propId: prop.propId,
      name: prop.name,
      tags: prop.tags.length > 0 ? prop.tags : inferPropTags(prop.propId),
    });
  }
  for (const rawId of visibleProps) {
    if (byId.has(rawId)) continue;
    const prettyName = rawId
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    byId.set(rawId, {
      propId: rawId,
      name: prettyName,
      tags: inferPropTags(rawId),
    });
  }
  const props = Array.from(byId.values());
  return {
    props,
    visibleProps: props.map((p) => p.propId),
  };
}

function pickTwists(seedHash: number, count = 2): string[] {
  const picked: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = Math.floor(seededUnitFloat(seedHash, 31 + i * 13) * DARK_FANTASY_TWIST_TABLE.length);
    const twist = DARK_FANTASY_TWIST_TABLE[idx];
    if (twist && !picked.includes(twist)) {
      picked.push(twist);
    }
  }
  return picked;
}

export class LazyLodMaterializer {
  private readonly deps: LazyLodMaterializerDeps;

  constructor(deps: LazyLodMaterializerDeps) {
    this.deps = deps;
  }

  /**
   * Walks PostgreSQL ltree ancestors + 1-hop neighbors + parent-owned shared edges + sibling dedup list.
   */
  async buildAncestorConstraintEnvelope(targetNode: WorldNode): Promise<AncestorConstraintEnvelope> {
    const ancestors = await this.deps.worldRepo.getAncestors(targetNode.path);
    const activeFacts: string[] = [];

    let biome = readString(targetNode.skeletonJson, 'biome', 'temperate_ash_march');
    let climate = 'cold_damp_ashfall';
    let currency = 'copper_bits';
    let phonemeStyle = 'harsh northern dark fantasy';
    let warStatus = 'SKIRMISH';
    const countryLaws: string[] = [];

    for (const anc of ancestors) {
      if (anc.id === targetNode.id) continue;
      climate = readString(anc.skeletonJson, 'climate', climate);
      currency = readString(anc.skeletonJson, 'currency', currency);
      phonemeStyle = readString(anc.skeletonJson, 'phonemeStyle', phonemeStyle);
      warStatus = readString(anc.skeletonJson, 'warStatus', warStatus);
      if (biome === 'temperate_ash_march') {
        biome = readString(anc.skeletonJson, 'biome', biome);
      }
      for (const law of readStringArray(anc.skeletonJson, 'countryLaws')) {
        if (!countryLaws.includes(law)) countryLaws.push(law);
      }
      const facts = await this.deps.worldRepo.listCanonicalFacts(anc.id, true);
      for (const fact of facts.slice(0, 4)) {
        activeFacts.push(fact.factStatement);
      }
    }

    // Resolve faction territory state from target or nearest ancestor
    let controllingFactionId: string | null = null;
    let contestState = 'STABLE';
    for (let i = ancestors.length - 1; i >= 0; i -= 1) {
      const anc = ancestors[i];
      if (!anc) continue;
      const territory = await this.deps.factionRepo.getTerritoryByNode(anc.id);
      if (territory) {
        controllingFactionId = territory.factionId;
        contestState = territory.contestState;
        break;
      }
    }

    // Parent-owned Shared Edge Contracts & 1-hop Neighbor Halo
    const neighbors = await this.deps.worldRepo.getNeighbors(targetNode.id);
    const sharedEdges = neighbors.map(({ edge, node }) => ({
      edgeId: edge.id,
      edgeType: edge.edgeType,
      directionHint: edge.directionHint,
      targetNodeId: node.id,
      targetName: node.name,
      contractJson: edge.contractJson,
    }));
    const neighborHalo1Hop = neighbors.map(({ node }) => ({
      nodeId: node.id,
      name: node.name,
      lodState: node.lodState,
      oneLineCanon: readString(node.skinJson, 'canonicalSummary', node.name),
    }));

    // Sibling negative constraints (anti-"50 Oakhavens" cliché dedup)
    const forbiddenNamesAndTropes: string[] = [];
    if (targetNode.parentId) {
      const siblings = await this.deps.worldRepo.getChildren(targetNode.parentId);
      for (const sib of siblings.slice(0, 15)) {
        if (sib.id === targetNode.id) continue;
        forbiddenNamesAndTropes.push(sib.name);
        const motif = sib.skinJson.architectureMotif;
        if (typeof motif === 'string' && motif.length > 0) {
          forbiddenNamesAndTropes.push(motif);
        }
      }
    }

    const existingTwists = readStringArray(targetNode.skeletonJson, 'assignedTwists');
    const assignedTwists =
      existingTwists.length > 0 ? existingTwists : pickTwists(targetNode.seedHash, 2);

    return {
      targetNodeId: targetNode.id,
      targetPath: targetNode.path,
      mutabilityZone: targetNode.mutabilityZone,
      hardInvariants: {
        worldTone: 'GRITTY_DARK_FANTASY_M',
        biome,
        climate,
        currency,
        countryLaws,
        phonemeStyle,
        ambientManaBand: classifyManaDensityBand(targetNode.ambientManaDensity),
      },
      currentMacroSnapshot: {
        controllingFactionId,
        warStatus,
        contestState,
        activeRegionalFacts: activeFacts.slice(0, 8),
      },
      sharedEdges,
      neighborHalo1Hop,
      forbiddenNamesAndTropes,
      assignedTwists,
    };
  }

  /**
   * Lazily materializes a STUBBED or UNSEEDED node using Redis-style single-flight locking (`materialize:{node_id}`).
   * For L5 POIs, generates POI + 2..5 L6 interior rooms + Tier-1 NPC stubs in ONE batched LLM call.
   */
  async materializeNode(nodeId: string, lockTtlMs = 15_000): Promise<MaterializeResult> {
    const preCheck = await this.deps.worldRepo.getNodeById(nodeId);
    if (!preCheck) {
      throw new Error(`Cannot materialize unknown node "${nodeId}"`);
    }
    if (preCheck.lodState === 'MATERIALIZED') {
      const envelope =
        Object.keys(preCheck.constraintEnvelope).length > 0
          ? (preCheck.constraintEnvelope as unknown as AncestorConstraintEnvelope)
          : await this.buildAncestorConstraintEnvelope(preCheck);
      return {
        node: preCheck,
        constraintEnvelope: envelope,
        createdChildren: [],
        createdEdges: [],
        createdNpcs: [],
        wasNewlyMaterialized: false,
      };
    }

    return this.deps.lockManager.withLock(`materialize:${nodeId}`, lockTtlMs, async () => {
      // Double-check inside single-flight lock to guarantee exactly-once LLM generation
      const current = await this.deps.worldRepo.getNodeById(nodeId);
      if (!current) {
        throw new Error(`Node "${nodeId}" vanished during materialization lock`);
      }
      if (current.lodState === 'MATERIALIZED') {
        const envelope =
          Object.keys(current.constraintEnvelope).length > 0
            ? (current.constraintEnvelope as unknown as AncestorConstraintEnvelope)
            : await this.buildAncestorConstraintEnvelope(current);
        return {
          node: current,
          constraintEnvelope: envelope,
          createdChildren: [],
          createdEdges: [],
          createdNpcs: [],
          wasNewlyMaterialized: false,
        };
      }

      const envelope = await this.buildAncestorConstraintEnvelope(current);
      const isBatchedL5Poi = current.lodLevel === 'L5';
      const nowIso = this.deps.clock.now().toISOString();

      const payload = await this.invokeLlmWithDedupGuard(current, envelope, isBatchedL5Poi);

      const createdChildren: WorldNode[] = [];
      const createdEdges: WorldEdge[] = [];
      const createdNpcs: NpcRecord[] = [];

      const currentDepth = LOD_LEVEL_TO_DEPTH[current.lodLevel];
      const slotBudget =
        typeof current.skeletonJson.poiSlotBudget === 'number'
          ? current.skeletonJson.poiSlotBudget
          : 4;

      // 1. Batched L5 + L6 rooms generation
      const roomSlugToId = new Map<string, string>();
      if (isBatchedL5Poi) {
        const roomsToCreate =
          payload.batchedRooms.length > 0
            ? payload.batchedRooms.slice(0, 5)
            : [
                {
                  slug: 'rm_entry',
                  name: `${payload.name} Threshold`,
                  sensoryBaseline: payload.sensoryBaseline,
                  visibleProps: ['weathered_doorframe'],
                  props: [],
                  canonicalSummary: `Entry chamber of ${payload.name}.`,
                  connectsToSlugs: [],
                },
              ];

        for (let i = 0; i < roomsToCreate.length; i += 1) {
          const roomSpec = roomsToCreate[i];
          if (!roomSpec) continue;
          const cleanSlug = slugToLtreeLabel(roomSpec.slug);
          const roomPath = joinLtreePath(current.path, cleanSlug);
          const roomId = `node_${deterministicSeedHash(roomPath) >>> 0}_${cleanSlug}`;
          const roomSeed = deterministicSeedHash(`${current.seedHash}:${roomPath}`);
          const roomMana = computeAmbientManaDensity({
            biome: envelope.hardInvariants.biome,
            seedHash: roomSeed,
          });
          const normalizedProps = buildStructuredProps(roomSpec.props, roomSpec.visibleProps);
          const roomNode = WorldNodeSchema.parse({
            id: roomId,
            slug: cleanSlug,
            name: roomSpec.name,
            lodLevel: 'L6',
            path: roomPath,
            parentId: current.id,
            lodState: 'MATERIALIZED',
            mutabilityZone: current.mutabilityZone,
            isInstancedTemplate: current.isInstancedTemplate,
            isPlayerFounded: current.isPlayerFounded,
            foundedByFactionId: current.foundedByFactionId,
            seedHash: roomSeed,
            skeletonJson: {
              biome: envelope.hardInvariants.biome,
              structuralIntegrity:
                typeof current.skeletonJson.structuralIntegrity === 'number'
                  ? current.skeletonJson.structuralIntegrity
                  : 85,
            },
            skinJson: {
              sensoryBaseline: roomSpec.sensoryBaseline,
              visibleProps: normalizedProps.visibleProps,
              props: normalizedProps.props,
              canonicalSummary: roomSpec.canonicalSummary,
            },
            constraintEnvelope: {},
            ambientFlagsJson: {},
            ambientManaDensity: roomMana,
            roomEpoch: 1,
            roomSeq: 0,
            macroTickVersion: current.macroTickVersion,
            lastVisitedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          await this.deps.worldRepo.upsertNode(roomNode);
          createdChildren.push(roomNode);
          roomSlugToId.set(cleanSlug, roomNode.id);
        }

        // Wire internal L6 room edges deterministically (fallback linear chain if connectsToSlugs empty)
        for (let i = 0; i < roomsToCreate.length; i += 1) {
          const roomSpec = roomsToCreate[i];
          if (!roomSpec) continue;
          const fromSlug = slugToLtreeLabel(roomSpec.slug);
          const fromId = roomSlugToId.get(fromSlug);
          if (!fromId) continue;

          const targets =
            roomSpec.connectsToSlugs.length > 0
              ? roomSpec.connectsToSlugs.map((s) => slugToLtreeLabel(s))
              : i + 1 < roomsToCreate.length
                ? [slugToLtreeLabel(roomsToCreate[i + 1]?.slug ?? '')]
                : [];

          for (const toSlug of targets) {
            const toId = roomSlugToId.get(toSlug);
            if (!toId || toId === fromId) continue;
            const edgeId = `edge_${[fromId, toId].sort().join('_')}`;
            if (createdEdges.some((e) => e.id === edgeId)) continue;
            const edge = WorldEdgeSchema.parse({
              id: edgeId,
              ownerParentId: current.id,
              fromNodeId: fromId,
              toNodeId: toId,
              edgeType: 'INTERIOR_PASSAGE',
              directionHint: null,
              isBidirectional: true,
              travelSecondsRealtime: 2,
              rumorLatencySeconds: 5,
              contractJson: { interiorOfPoiId: current.id },
              createdAt: nowIso,
            });
            await this.deps.worldRepo.upsertEdge(edge);
            createdEdges.push(edge);
          }
        }
      } else if (currentDepth < 5 && payload.proposedStubs.length > 0) {
        // 2. Stub-First Reference Binding for L2..L4 (strictly bounded by slotBudget)
        const childLod = DEPTH_TO_LOD_LEVEL[(currentDepth + 1) as LodDepth];
        const existingChildren = await this.deps.worldRepo.getChildren(current.id);
        const remainingBudget = Math.max(0, slotBudget - existingChildren.length);
        const existingLowerNames = new Set(existingChildren.map((c) => c.name.toLowerCase()));

        for (const stub of payload.proposedStubs.slice(0, remainingBudget)) {
          if (existingLowerNames.has(stub.name.toLowerCase())) continue;
          const cleanSlug = slugToLtreeLabel(stub.slug);
          const childPath = joinLtreePath(current.path, cleanSlug);
          const childSeed = deterministicSeedHash(`${current.seedHash}:${childPath}`);
          const childNode = WorldNodeSchema.parse({
            id: `node_${childSeed >>> 0}_${cleanSlug}`,
            slug: cleanSlug,
            name: stub.name,
            lodLevel: childLod,
            path: childPath,
            parentId: current.id,
            lodState: 'STUBBED',
            mutabilityZone: current.mutabilityZone,
            isInstancedTemplate: false,
            isPlayerFounded: false,
            foundedByFactionId: null,
            seedHash: childSeed,
            skeletonJson: {
              biome: envelope.hardInvariants.biome,
              stubTags: stub.tags,
              poiSlotBudget: childLod === 'L5' ? 4 : 5,
              structuralIntegrity: 85,
            },
            skinJson: {
              canonicalSummary: stub.summary,
            },
            constraintEnvelope: {},
            ambientFlagsJson: {},
            ambientManaDensity: computeAmbientManaDensity({
              biome: envelope.hardInvariants.biome,
              seedHash: childSeed,
            }),
            roomEpoch: 1,
            roomSeq: 0,
            macroTickVersion: current.macroTickVersion,
            lastVisitedAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          await this.deps.worldRepo.upsertNode(childNode);
          createdChildren.push(childNode);
          existingLowerNames.add(stub.name.toLowerCase());
        }
      }

      // 3. Create Tier-1 NPC STUBs bundled with materialization
      const defaultNpcNodeId = createdChildren[0]?.id ?? current.id;
      for (let i = 0; i < payload.npcStubs.slice(0, 4).length; i += 1) {
        const stub = payload.npcStubs[i];
        if (!stub) continue;
        const targetRoomId = stub.roomSlug
          ? (roomSlugToId.get(slugToLtreeLabel(stub.roomSlug)) ?? defaultNpcNodeId)
          : defaultNpcNodeId;
        const npcId = `npc_${deterministicSeedHash(`${current.id}:${stub.name}:${i}`) >>> 0}`;
        const npc = NpcRecordSchema.parse({
          id: npcId,
          homeNodeId: targetRoomId,
          currentNodeId: targetRoomId,
          factionId: envelope.currentMacroSnapshot.controllingFactionId,
          npcLod: 'STUB',
          name: stub.name,
          roleTitle: stub.roleTitle,
          personaJson: {
            stubTags: stub.stubTags,
            knowledgeScopeNodeIds: [targetRoomId, current.id],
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
        await this.deps.npcRepo.upsertNpc(npc);
        createdNpcs.push(npc);
      }

      // 4. Commit parent node canon
      const materializedNode = WorldNodeSchema.parse({
        ...current,
        name: payload.name,
        lodState: 'MATERIALIZED',
        skeletonJson: {
          ...current.skeletonJson,
          assignedTwists: envelope.assignedTwists,
        },
        skinJson: {
          ...current.skinJson,
          name: payload.name,
          epithet: payload.epithet,
          architectureMotif: payload.architectureMotif,
          sensoryBaseline: payload.sensoryBaseline,
          localHistoryBrief: payload.localHistoryBrief,
          canonicalSummary: payload.canonicalSummary,
          deviationsFromParent: payload.deviationsFromParent,
        },
        constraintEnvelope: envelope as unknown as Record<string, unknown>,
        lastVisitedAt: nowIso,
        updatedAt: nowIso,
      });

      await this.deps.worldRepo.upsertNode(materializedNode);

      return {
        node: materializedNode,
        constraintEnvelope: envelope,
        createdChildren,
        createdEdges,
        createdNpcs,
        wasNewlyMaterialized: true,
      };
    });
  }

  private async invokeLlmWithDedupGuard(
    node: WorldNode,
    envelope: AncestorConstraintEnvelope,
    isBatchedL5Poi: boolean,
  ): Promise<MaterializedSkinPayload> {
    const forbiddenSet = new Set(envelope.forbiddenNamesAndTropes.map((n) => n.toLowerCase()));
    const systemPrompt = [
      'You are the Canonical World Materializer for a Gritty Dark Fantasy (M-rated) text MMORPG.',
      'Obey ALL hard invariants, parent laws, shared edge contracts, and 1-hop neighbor facts with ZERO retcon.',
      'NEVER reuse any name or motif listed in forbiddenNamesAndTropes.',
      isBatchedL5Poi
        ? 'This is an L5 POI: generate the POI skin plus 2 to 5 connected L6 interior rooms in batchedRooms and 1 to 4 Tier-1 npcStubs in one JSON response.'
        : 'Generate the node semantic skin, up to 4 proposedStubs for child slots, and optional Tier-1 npcStubs.',
    ].join('\n');

    const response = await this.deps.llmClient.completeJson(
      {
        tier: 'MID_CREATIVE',
        purpose: isBatchedL5Poi ? 'MATERIALIZE_L5_L6_BATCH' : `MATERIALIZE_${node.lodLevel}`,
        systemSegments: [
          {
            cacheKey: 'worldgen_materializer_v1',
            ttl: '1h',
            content: systemPrompt,
          },
        ],
        userPayload: JSON.stringify({
          nodeId: node.id,
          lodLevel: node.lodLevel,
          existingStubName: node.name,
          constraintEnvelope: envelope,
        }),
        temperature: 0.7,
        thinkingBudget: 0,
      },
      MaterializedSkinPayloadSchema,
    );

    const payload = MaterializedSkinPayloadSchema.parse(response.data);
    // Deterministic dedup safeguard if the LLM still collided with a sibling name
    if (forbiddenSet.has(payload.name.toLowerCase())) {
      const suffix = envelope.assignedTwists[0]?.split('_')[0] ?? 'hollow';
      const disambiguated = `${payload.name} of the ${suffix.charAt(0).toUpperCase()}${suffix.slice(1)}`;
      return {
        ...payload,
        name: disambiguated,
      };
    }
    return payload;
  }

  async hibernateNode(nodeId: string): Promise<WorldNode> {
    const node = await this.deps.worldRepo.getNodeById(nodeId);
    if (!node) throw new Error(`Node "${nodeId}" not found`);
    if (node.lodState !== 'MATERIALIZED') return node;
    const updated: WorldNode = {
      ...node,
      lodState: 'HIBERNATED',
      updatedAt: this.deps.clock.now().toISOString(),
    };
    return this.deps.worldRepo.upsertNode(updated);
  }

  async wakeNode(nodeId: string): Promise<WorldNode> {
    const node = await this.deps.worldRepo.getNodeById(nodeId);
    if (!node) throw new Error(`Node "${nodeId}" not found`);
    if (node.lodState !== 'HIBERNATED') return node;
    const nowIso = this.deps.clock.now().toISOString();
    const updated: WorldNode = {
      ...node,
      lodState: 'MATERIALIZED',
      lastVisitedAt: nowIso,
      updatedAt: nowIso,
    };
    return this.deps.worldRepo.upsertNode(updated);
  }

  /**
   * Population-gated horizontal Country unlock (D4: anti-Ghost-Town topology).
   */
  evaluateHorizontalCountryUnlock(params: {
    activeDau: number;
    activeRegionCount: number;
    minPlayersPerRegion?: number;
    frontierExpeditionCompleted?: boolean;
  }): HorizontalUnlockDecision {
    const required = params.minPlayersPerRegion ?? 30;
    const regions = Math.max(1, params.activeRegionCount);
    const density = params.activeDau / regions;

    if (params.frontierExpeditionCompleted && density >= required * 0.75) {
      return {
        unlocked: true,
        reason: 'Frontier Expedition completed and server population density threshold met.',
        densityPerRegion: density,
        requiredDensityPerRegion: required,
      };
    }

    if (density >= required) {
      return {
        unlocked: true,
        reason: 'Active DAU per region exceeded horizontal expansion threshold.',
        densityPerRegion: density,
        requiredDensityPerRegion: required,
      };
    }

    return {
      unlocked: false,
      reason: 'Population density below threshold; keep neighboring L1 countries STUBBED to preserve hub density.',
      densityPerRegion: density,
      requiredDensityPerRegion: required,
    };
  }

  /**
   * Instantiates an isolated Major Boss Lair from an `isInstancedTemplate = true` L5 node (D4).
   */
  async instantiateBossLairInstance(params: {
    templateNodeId: string;
    partyId: string;
    partyPlayerIds: string[];
  }): Promise<BossLairInstance> {
    const template = await this.deps.worldRepo.getNodeById(params.templateNodeId);
    if (!template) {
      throw new Error(`Boss lair template "${params.templateNodeId}" not found`);
    }
    if (!template.isInstancedTemplate) {
      throw new Error(`Node "${params.templateNodeId}" is not marked isInstancedTemplate=true`);
    }

    const nowIso = this.deps.clock.now().toISOString();
    const instanceId = `inst_${template.slug}_${slugToLtreeLabel(params.partyId)}_${this.deps.clock.nowMs()}`;
    const instancedNode = WorldNodeSchema.parse({
      ...template,
      id: instanceId,
      isInstancedTemplate: false,
      skeletonJson: {
        ...template.skeletonJson,
        instancedFromTemplateId: template.id,
        partyId: params.partyId,
        partyPlayerIds: params.partyPlayerIds,
      },
      roomEpoch: 1,
      roomSeq: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    return {
      instanceId,
      templateNodeId: template.id,
      partyId: params.partyId,
      partyPlayerIds: [...params.partyPlayerIds],
      instancedNode,
      createdAt: nowIso,
    };
  }
}
