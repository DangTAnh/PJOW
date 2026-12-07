import {
  DEPTH_TO_LOD_LEVEL,
  HIDDEN_PHYSICS_BOUNDS,
  classifyManaDensityBand,
  type LodDepth,
  type LodLevel,
  type ManaDensityBand,
} from '@pjow/shared-contracts';

const LTREE_LABEL_REGEX = /^[a-z0-9_]{1,64}$/;

/**
 * Normalizes an arbitrary string slug into a valid PostgreSQL ltree label (`[a-z0-9_]+`).
 */
export function slugToLtreeLabel(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return normalized.length > 0 ? normalized : 'node';
}

export function isValidLtreeLabel(label: string): boolean {
  return LTREE_LABEL_REGEX.test(label);
}

export function isValidLtreePath(path: string): boolean {
  if (!path) return false;
  const parts = path.split('.');
  if (parts.length < 1 || parts.length > 7) return false;
  return parts.every((p) => isValidLtreeLabel(p));
}

export function joinLtreePath(parentPath: string, childSlug: string): string {
  const label = slugToLtreeLabel(childSlug);
  const full = `${parentPath}.${label}`;
  if (!isValidLtreePath(full)) {
    throw new Error(`Invalid ltree path constructed: "${full}"`);
  }
  return full;
}

/**
 * Returns 0-indexed LOD depth matching L0..L6:
 * - 'w_ashen' => 0 (L0)
 * - 'w_ashen.c_ashveil' => 1 (L1)
 * - ... up to depth 6 (L6)
 */
export function getLtreeDepth(path: string): LodDepth {
  const segments = path.split('.').filter((s) => s.length > 0);
  const depth = segments.length - 1;
  if (depth < 0 || depth > 6) {
    throw new Error(`ltree path "${path}" has depth ${depth}, expected 0..6`);
  }
  return depth as LodDepth;
}

export function getLtreeLodLevel(path: string): LodLevel {
  return DEPTH_TO_LOD_LEVEL[getLtreeDepth(path)];
}

export function getParentLtreePath(path: string): string | null {
  const idx = path.lastIndexOf('.');
  if (idx === -1) return null;
  return path.slice(0, idx);
}

/**
 * Returns ancestor paths ordered from L0 root downward.
 * When `includeSelf` is true (default), includes `path` itself (matching Postgres `path @> target`).
 */
export function getAncestorLtreePaths(path: string, includeSelf = true): string[] {
  const parts = path.split('.').filter((s) => s.length > 0);
  const result: string[] = [];
  const limit = includeSelf ? parts.length : parts.length - 1;
  for (let i = 1; i <= limit; i += 1) {
    result.push(parts.slice(0, i).join('.'));
  }
  return result;
}

/**
 * Evaluates PostgreSQL `ancestorPath @> descendantPath` semantics.
 */
export function isLtreeAncestor(ancestorPath: string, descendantPath: string): boolean {
  if (ancestorPath === descendantPath) return true;
  return descendantPath.startsWith(`${ancestorPath}.`);
}

export function isLtreeDirectChild(parentPath: string, candidatePath: string): boolean {
  return getParentLtreePath(candidatePath) === parentPath;
}

export function areLtreeSiblings(pathA: string, pathB: string): boolean {
  if (pathA === pathB) return false;
  const parentA = getParentLtreePath(pathA);
  const parentB = getParentLtreePath(pathB);
  return parentA !== null && parentA === parentB;
}

/**
 * Deterministic 32-bit signed integer seed hash (FNV-1a), suitable for PostgreSQL INT `seed_hash`.
 */
export function deterministicSeedHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

/**
 * Deterministic PRNG returning a float in [0, 1) from an integer seed and salt.
 */
export function seededUnitFloat(seedHash: number, salt: number): number {
  let x = (seedHash ^ Math.imul(salt | 0, 0x9e3779b1)) | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

const BIOME_MANA_BASELINES: Record<string, { base: number; spread: number }> = {
  lead_mines: { base: 2.2, spread: 1.8 },
  iron_quarry: { base: 3.4, spread: 1.4 },
  arid_steppe: { base: 4.0, spread: 2.0 },
  cinder_basin: { base: 10.0, spread: 3.5 },
  temperate_plains: { base: 12.0, spread: 4.0 },
  coastal_port: { base: 10.5, spread: 3.0 },
  ash_marsh: { base: 28.0, spread: 12.0 },
  blighted_fen: { base: 36.0, spread: 14.0 },
  battlefield_mire: { base: 44.0, spread: 15.0 },
  bleakspire_wastes: { base: 82.0, spread: 28.0 },
  sunken_ossuary: { base: 112.0, spread: 35.0 },
  rift_scar: { base: 155.0, spread: 40.0 },
};

/**
 * Deterministically computes ambient_mana_density in canonical 0.5..200.0 MP/cm³ scale.
 */
export function computeAmbientManaDensity(params: {
  biome: string;
  seedHash: number;
  ancestorModifier?: number;
}): number {
  const key = params.biome.trim().toLowerCase();
  const profile = BIOME_MANA_BASELINES[key] ?? { base: 12.0, spread: 6.0 };
  const noise = (seededUnitFloat(params.seedHash, 17) * 2 - 1) * profile.spread;
  const raw = profile.base + noise + (params.ancestorModifier ?? 0);
  const clamped = Math.max(
    HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.min,
    Math.min(HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.max, raw),
  );
  return Math.round(clamped * 100) / 100;
}

const DIEGETIC_MANA_PROSE: Record<ManaDensityBand, string> = {
  ARID: 'The air tastes of cold iron dust and dry chalk; your inner currents strain outward against the hollow stillness.',
  NORMAL: 'A thin, steady chill settles over the stone, carrying only a faint, even hum beneath the quiet.',
  DENSE: 'Static clings heavily to every breath, raising fine hairs along your nape with the bitter tang of ozone and wet ash.',
  SATURATED: 'The shadows shimmer like heated pitch; every vein beneath your skin throbs under an oppressive, suffocating pressure.',
};

/**
 * Pure diegetic prose translation of ambient_mana_density (D8: ZERO raw numbers leaked).
 */
export function describeManaDensityDiegetically(densityMpPerCm3: number): string {
  const band = classifyManaDensityBand(densityMpPerCm3);
  return DIEGETIC_MANA_PROSE[band];
}

export function describeManaBandDiegetically(band: ManaDensityBand): string {
  return DIEGETIC_MANA_PROSE[band];
}
