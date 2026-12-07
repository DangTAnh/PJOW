import { z } from 'zod';
import {
  BladesEffectSchema,
  BladesPositionSchema,
  PrecedentRecordSchema,
  type LlmClient,
  type PrecedentMatch,
  type PrecedentRecord,
  type PrecedentRepository,
} from '@pjow/shared-contracts';
import type { ManaEmissionSite } from '../axioms/mana-physics.js';

export const CompiledFastPathRuleSchema = z.object({
  version: z.number().int().min(1).default(1),
  minCoreDensityDelta: z.number().min(0),
  dischargeRateMpPerSec: z.number().positive(),
  durationSec: z.number().positive(),
  isPropulsionAttempt: z.boolean().default(false),
  emissionSite: z.enum(['hands', 'ankles', 'feet', 'core', 'conduit']).default('hands'),
  maxEffectTier: BladesEffectSchema,
  defaultPosition: BladesPositionSchema.default('RISKY'),
  requiredActorTags: z.array(z.string().min(1)).default([]),
  requiredSceneTags: z.array(z.string().min(1)).default([]),
  rulingSummary: z.string().min(1),
});
export type CompiledFastPathRule = z.infer<typeof CompiledFastPathRuleSchema>;

export interface ProposePrecedentInput {
  readonly precedentCode: string;
  readonly title: string;
  readonly axiomCodes: string[];
  readonly phenomenonDescription: string;
  readonly conservationFormula: Record<string, unknown>;
  readonly discovererPlayerId: string | null;
  readonly discoveredAtNodeId: string | null;
  readonly fastPathCandidate?: CompiledFastPathRule | null;
}

export interface PrecedentLookupResult {
  readonly match: PrecedentMatch | null;
  readonly compiledRule: CompiledFastPathRule | null;
  readonly bypassReasoning: boolean;
}

const TOKEN_EMBEDDING_DIMS = 64;

/**
 * Deterministic fallback bag-of-ngrams embedding for offline/unit-test environments
 * when an external embedding provider is unavailable.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(TOKEN_EMBEDDING_DIMS).fill(0);
  const normalized = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s_-]/g, ' ');

  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % TOKEN_EMBEDDING_DIMS;
    vec[idx] = (vec[idx] ?? 0) + 1;
  }

  let normSq = 0;
  for (const v of vec) {
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    return vec;
  }
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface PrecedentEngineOptions {
  readonly repo: PrecedentRepository;
  readonly llmClient?: Pick<LlmClient, 'embed'>;
  readonly now?: () => Date;
  readonly minSimilarity?: number;
  readonly autoCompileThreshold?: number;
}

/**
 * Manages First-Principles Precedent Registry lifecycle (D14 & D15 Optimization #3):
 *   PROPOSED -> VERIFIED_CONSERVATION -> FROZEN_CANON (with cached compiled_fast_path_json)
 *   or REJECTED_ARCHIVE / REVOKED.
 */
export class PrecedentRegistryEngine {
  private readonly repo: PrecedentRepository;
  private readonly llmClient?: Pick<LlmClient, 'embed'>;
  private readonly now: () => Date;
  private readonly minSimilarity: number;
  private readonly autoCompileThreshold: number;

  constructor(options: PrecedentEngineOptions) {
    this.repo = options.repo;
    this.llmClient = options.llmClient;
    this.now = options.now ?? (() => new Date());
    this.minSimilarity = options.minSimilarity ?? 0.78;
    this.autoCompileThreshold = options.autoCompileThreshold ?? 1;
  }

  private async embedText(text: string): Promise<number[]> {
    if (this.llmClient) {
      const vectors = await this.llmClient.embed([text]);
      const first = vectors[0];
      if (first && first.length > 0) {
        return first;
      }
    }
    return computeDeterministicEmbedding(text);
  }

  async proposePrecedent(input: ProposePrecedentInput): Promise<PrecedentRecord> {
    const embedding = await this.embedText(
      `${input.title} ${input.phenomenonDescription} ${input.axiomCodes.join(' ')}`,
    );

    const record = PrecedentRecordSchema.parse({
      id: `prec_${input.precedentCode}_${this.now().getTime()}`,
      precedentCode: input.precedentCode,
      title: input.title,
      status: 'PROPOSED',
      axiomCodes: input.axiomCodes,
      phenomenonDescription: input.phenomenonDescription,
      conservationFormula: input.conservationFormula,
      compiledFastPathJson: input.fastPathCandidate
        ? CompiledFastPathRuleSchema.parse(input.fastPathCandidate)
        : null,
      discovererPlayerId: input.discovererPlayerId,
      discoveredAtNodeId: input.discoveredAtNodeId,
      embedding,
      hitCount: 0,
      createdAt: this.now().toISOString(),
      frozenAt: null,
    });

    return this.repo.upsertPrecedent(record);
  }

  /**
   * Transitions PROPOSED -> VERIFIED_CONSERVATION -> FROZEN_CANON.
   * Rejects into REJECTED_ARCHIVE if conservation invariants fail.
   */
  async verifyAndFreezePrecedent(params: {
    readonly precedentId: string;
    readonly conservationPassed: boolean;
    readonly compiledRule?: CompiledFastPathRule;
  }): Promise<PrecedentRecord> {
    const existing = await this.repo.getById(params.precedentId);
    if (!existing) {
      throw new Error(`Precedent not found: ${params.precedentId}`);
    }

    if (!params.conservationPassed) {
      return this.repo.upsertPrecedent({
        ...existing,
        status: 'REJECTED_ARCHIVE',
        compiledFastPathJson: null,
      });
    }

    const validatedFastPath = params.compiledRule
      ? CompiledFastPathRuleSchema.parse(params.compiledRule)
      : existing.compiledFastPathJson
        ? CompiledFastPathRuleSchema.parse(existing.compiledFastPathJson)
        : null;

    // Step 1: VERIFIED_CONSERVATION
    const verified = await this.repo.upsertPrecedent({
      ...existing,
      status: 'VERIFIED_CONSERVATION',
      compiledFastPathJson: validatedFastPath,
    });

    // Step 2: FROZEN_CANON (with optional compiled fast-path cached on the record)
    const frozen = await this.repo.upsertPrecedent({
      ...verified,
      status: 'FROZEN_CANON',
      frozenAt: this.now().toISOString(),
      compiledFastPathJson: validatedFastPath,
    });

    return frozen;
  }

  async compileFastPath(
    precedentId: string,
    rule: CompiledFastPathRule,
  ): Promise<PrecedentRecord> {
    const existing = await this.repo.getById(precedentId);
    if (!existing) {
      throw new Error(`Precedent not found: ${precedentId}`);
    }
    if (existing.status !== 'FROZEN_CANON') {
      throw new Error(
        `Cannot compile fast-path for precedent in status ${existing.status}; must be FROZEN_CANON.`,
      );
    }

    const validated = CompiledFastPathRuleSchema.parse(rule);
    return this.repo.upsertPrecedent({
      ...existing,
      compiledFastPathJson: validated,
    });
  }

  async revokePrecedent(precedentId: string): Promise<PrecedentRecord> {
    const existing = await this.repo.getById(precedentId);
    if (!existing) {
      throw new Error(`Precedent not found: ${precedentId}`);
    }
    return this.repo.upsertPrecedent({
      ...existing,
      status: 'REVOKED',
      compiledFastPathJson: null,
    });
  }

  /**
   * Queries FROZEN_CANON precedents via pgvector port.
   * When a match carries a valid `compiled_fast_path_json`, sets `bypassReasoning = true`
   * so VerdictEngine drops `thinkingBudget` to 0 (Optimization #3 — D15).
   */
  async lookupMatchingPrecedent(params: {
    readonly intentSummary: string;
    readonly involvedTags?: readonly string[];
    readonly topK?: number;
  }): Promise<PrecedentLookupResult> {
    const queryText = [params.intentSummary, ...(params.involvedTags ?? [])].join(' ');
    const queryEmbedding = await this.embedText(queryText);

    const matches = await this.repo.searchSimilar({
      queryEmbedding,
      minSimilarity: this.minSimilarity,
      topK: params.topK ?? 3,
      onlyFrozenCanon: true,
    });

    const best = matches[0];
    if (!best) {
      return {
        match: null,
        compiledRule: null,
        bypassReasoning: false,
      };
    }

    await this.repo.incrementHitCount(best.precedent.id);

    let compiledRule: CompiledFastPathRule | null = null;
    if (best.precedent.compiledFastPathJson) {
      const parsed = CompiledFastPathRuleSchema.safeParse(best.precedent.compiledFastPathJson);
      if (parsed.success) {
        compiledRule = parsed.data;
      }
    }

    const meetsThreshold = best.precedent.hitCount + 1 >= this.autoCompileThreshold;

    return {
      match: best,
      compiledRule,
      bypassReasoning: compiledRule !== null && meetsThreshold,
    };
  }
}

export function buildCompiledRuleFromManaSimulation(params: {
  readonly minCoreDensityDelta: number;
  readonly dischargeRateMpPerSec: number;
  readonly durationSec: number;
  readonly isPropulsionAttempt: boolean;
  readonly emissionSite: ManaEmissionSite;
  readonly rulingSummary: string;
}): CompiledFastPathRule {
  return CompiledFastPathRuleSchema.parse({
    version: 1,
    minCoreDensityDelta: params.minCoreDensityDelta,
    dischargeRateMpPerSec: params.dischargeRateMpPerSec,
    durationSec: params.durationSec,
    isPropulsionAttempt: params.isPropulsionAttempt,
    emissionSite: params.emissionSite,
    maxEffectTier: params.isPropulsionAttempt ? 'LIMITED' : 'STANDARD',
    defaultPosition: params.isPropulsionAttempt ? 'DESPERATE' : 'RISKY',
    requiredActorTags: [],
    requiredSceneTags: [],
    rulingSummary: params.rulingSummary,
  });
}
