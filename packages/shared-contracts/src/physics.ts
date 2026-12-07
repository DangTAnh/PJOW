import { z } from 'zod';
import type { ManaDensityBand } from './enums.js';

/**
 * Canonical Semi-Quantitative Hidden Physics Scale (D8, D14).
 * Strictly invisible to player chat UI; enforced deterministically inside the Harness.
 */
export const HIDDEN_PHYSICS_BOUNDS = {
  ambientManaDensity: {
    min: 0.5,
    max: 200.0,
    aridUpperExclusive: 5.0,
    normalUpperInclusive: 20.0,
    denseUpperInclusive: 60.0,
    defaultCapital: 10.0,
  },
  coreDensity: {
    min: 1.0,
    max: 500.0,
    defaultNovice: 12.0,
    practicedReference: 35.0,
    archmageReference: 180.0,
  },
  channelTolerance: {
    minExclusive: 0.0,
    defaultMpPerSec: 18.0,
  },
  bodyIntegrity: {
    min: 0.0,
    max: 100.0,
    defaultFull: 100.0,
  },
  toxicityLoad: {
    min: 0.0,
    max: 100.0,
    defaultClean: 0.0,
  },
  manaOverloadMaxRatio: 1.25,
  dormancyDays: {
    min: 30,
    max: 60,
    defaultDays: 45,
  },
  uniquePowerBudget: {
    minApproved: 90,
    maxApproved: 150,
    absoluteMin: 1,
    absoluteMax: 150,
  },
} as const;

export const AmbientManaDensitySchema = z
  .number()
  .min(HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.min)
  .max(HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.max);

export const CoreDensitySchema = z
  .number()
  .min(HIDDEN_PHYSICS_BOUNDS.coreDensity.min)
  .max(HIDDEN_PHYSICS_BOUNDS.coreDensity.max);

export const ChannelToleranceSchema = z.number().positive();

export const BodyIntegritySchema = z
  .number()
  .min(HIDDEN_PHYSICS_BOUNDS.bodyIntegrity.min)
  .max(HIDDEN_PHYSICS_BOUNDS.bodyIntegrity.max);

export const ToxicityLoadSchema = z
  .number()
  .min(HIDDEN_PHYSICS_BOUNDS.toxicityLoad.min)
  .max(HIDDEN_PHYSICS_BOUNDS.toxicityLoad.max);

/**
 * Classifies ambient_mana_density (MP/cm³) into canonical diegetic bands:
 *  - < 5       => ARID
 *  - 5 .. 20   => NORMAL (Capital ~10)
 *  - > 20 .. 60 => DENSE
 *  - > 60      => SATURATED
 */
export function classifyManaDensityBand(densityMpPerCm3: number): ManaDensityBand {
  if (densityMpPerCm3 < HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.aridUpperExclusive) {
    return 'ARID';
  }
  if (densityMpPerCm3 <= HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.normalUpperInclusive) {
    return 'NORMAL';
  }
  if (densityMpPerCm3 <= HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.denseUpperInclusive) {
    return 'DENSE';
  }
  return 'SATURATED';
}

export const WoundSeveritySchema = z.enum(['MINOR', 'MODERATE', 'SEVERE', 'CRITICAL']);
export type WoundSeverity = z.infer<typeof WoundSeveritySchema>;

export const WoundRecordSchema = z.object({
  id: z.string().min(1).optional(),
  bodyPart: z.string().min(1),
  severity: WoundSeveritySchema,
  bleeding: z.boolean().default(false),
  description: z.string().min(1),
});
export type WoundRecord = z.infer<typeof WoundRecordSchema>;

export const PlayerHiddenPhysicsSchema = z
  .object({
    playerId: z.string().min(1),
    coreDensity: CoreDensitySchema.default(HIDDEN_PHYSICS_BOUNDS.coreDensity.defaultNovice),
    manaReserve: z.number().min(0).default(100),
    manaMax: z.number().positive().default(100),
    channelTolerance: ChannelToleranceSchema.default(
      HIDDEN_PHYSICS_BOUNDS.channelTolerance.defaultMpPerSec,
    ),
    channelHeat: z.number().min(0).default(0),
    bodyIntegrity: BodyIntegritySchema.default(HIDDEN_PHYSICS_BOUNDS.bodyIntegrity.defaultFull),
    staminaReserve: z.number().min(0).default(100),
    toxicityLoad: ToxicityLoadSchema.default(HIDDEN_PHYSICS_BOUNDS.toxicityLoad.defaultClean),
    activeWounds: z.array(WoundRecordSchema).default([]),
    tags: z.array(z.string().min(1)).default([]),
    version: z.number().int().min(1).default(1),
    updatedAt: z.string().datetime().optional(),
  })
  .refine(
    (p) => p.manaReserve <= p.manaMax * HIDDEN_PHYSICS_BOUNDS.manaOverloadMaxRatio,
    {
      message: 'manaReserve cannot exceed 1.25x manaMax (hard overload ceiling)',
      path: ['manaReserve'],
    },
  );
export type PlayerHiddenPhysics = z.infer<typeof PlayerHiddenPhysicsSchema>;
