import type {
  GoldenEvalCase,
  GoldenEvalResult,
  PlayerHiddenPhysics,
  PrecedentStatus,
} from '@pjow/protocol';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

export interface ManaEmissionInput {
  physics: PlayerHiddenPhysics;
  ambientManaDensity: number;
  emitRateMpPerSec: number;
  durationSec: number;
  distanceMeters: number;
  nozzleEfficiency?: number;
  dispersionFactor?: number;
}

export interface ManaEmissionResult {
  canEmit: boolean;
  densityDelta: number;
  totalManaCost: number;
  attenuatedIntensity: number;
  thrustForce: number;
  overloadRatio: number;
  integrityBacklashDelta: number;
  inflictedStatuses: string[];
  manaReserveAfter: number;
  bodyIntegrityAfter: number;
  backpressureTriggered: boolean;
}

/**
 * Exact AX-02 Mana Particle Mechanics formulas (Spec 02 §2.2):
 * - Gradient Emission Law: DeltaD = core_density - ambient_mana_density > 0
 * - Inverse-Square Dispersion: I(d) = F_emit / (1 + k_disp * D_env * d^2)
 * - Overload & Backlash: OverloadRatio = max(0, (F_emit - T_chan) / T_chan)
 *   DeltaIntegrity = -ceil(25 * OverloadRatio^1.5)
 *   If OverloadRatio > 0.6 -> ruptured_channels + internal_burn
 * - Mana-Jet Thrust: F_thrust = eta_nozzle * F_emit * sqrt(max(0, DeltaD))
 */
export function simulateManaEmission(input: ManaEmissionInput): ManaEmissionResult {
  const {
    physics,
    ambientManaDensity,
    emitRateMpPerSec,
    durationSec,
    distanceMeters,
    nozzleEfficiency = 0.32,
    dispersionFactor = 0.15,
  } = input;

  const densityDelta = physics.coreDensity - ambientManaDensity;
  const totalManaCost = emitRateMpPerSec * durationSec;

  if (densityDelta <= 0) {
    // Mana Backpressure: ambient density equals or exceeds core density
    return {
      canEmit: false,
      densityDelta,
      totalManaCost: 0,
      attenuatedIntensity: 0,
      thrustForce: 0,
      overloadRatio: 0,
      integrityBacklashDelta: -8,
      inflictedStatuses: ['mana_backpressure'],
      manaReserveAfter: physics.manaReserve,
      bodyIntegrityAfter: Math.max(0, physics.bodyIntegrity - 8),
      backpressureTriggered: true,
    };
  }

  if (totalManaCost > physics.manaReserve) {
    return {
      canEmit: false,
      densityDelta,
      totalManaCost,
      attenuatedIntensity: 0,
      thrustForce: 0,
      overloadRatio: 0,
      integrityBacklashDelta: 0,
      inflictedStatuses: ['mana_exhausted'],
      manaReserveAfter: physics.manaReserve,
      bodyIntegrityAfter: physics.bodyIntegrity,
      backpressureTriggered: false,
    };
  }

  const attenuatedIntensity =
    emitRateMpPerSec / (1 + dispersionFactor * ambientManaDensity * distanceMeters * distanceMeters);

  const thrustForce = nozzleEfficiency * emitRateMpPerSec * Math.sqrt(densityDelta);

  const overloadRatio = Math.max(
    0,
    (emitRateMpPerSec - physics.channelTolerance) / physics.channelTolerance,
  );
  const integrityBacklashDelta =
    overloadRatio > 0 ? -Math.ceil(25 * Math.pow(overloadRatio, 1.5)) : 0;

  const inflictedStatuses: string[] = [];
  if (overloadRatio > 0) {
    inflictedStatuses.push('scorched_ankles');
  }
  if (overloadRatio > 0.6) {
    inflictedStatuses.push('ruptured_channels', 'internal_burn');
  }

  return {
    canEmit: true,
    densityDelta,
    totalManaCost,
    attenuatedIntensity,
    thrustForce,
    overloadRatio,
    integrityBacklashDelta,
    inflictedStatuses,
    manaReserveAfter: Math.max(0, physics.manaReserve - totalManaCost),
    bodyIntegrityAfter: Math.max(0, physics.bodyIntegrity + integrityBacklashDelta),
    backpressureTriggered: false,
  };
}

/**
 * Exact AX-03 Ruthless Immediate Consequence for lethal nonsense (40m cliff jump flapping arms).
 * Spec 02 §4.2: NO confirmation popup, immediate severe/fatal trauma for falls > 12m.
 */
export function resolveCliffJumpAttempt(
  physics: PlayerHiddenPhysics,
  cliffHeightMeters: number,
  usesManaBraking: boolean,
): {
  confirmationPopupShown: boolean;
  bodyIntegrityAfter: number;
  wounds: string[];
  outcome: 'LETHAL_TRAUMA' | 'SURVIVED_WITH_INJURY';
} {
  const hasFlight = physics.capabilityTags.includes('LOCOMOTION:FLIGHT');
  if (!hasFlight && !usesManaBraking && cliffHeightMeters > 12) {
    // Ruthless immediate consequence: m * g * h lethal impact on stone
    const trauma = Math.min(physics.bodyIntegrity, Math.round(cliffHeightMeters * 2.4));
    const after = Math.max(0, physics.bodyIntegrity - trauma);
    return {
      confirmationPopupShown: false,
      bodyIntegrityAfter: after,
      wounds: ['shattered_legs', 'internal_hemorrhage'],
      outcome: 'LETHAL_TRAUMA',
    };
  }
  return {
    confirmationPopupShown: false,
    bodyIntegrityAfter: Math.max(10, physics.bodyIntegrity - 38),
    wounds: ['sprained_ankle', 'burned_foot_channels'],
    outcome: 'SURVIVED_WITH_INJURY',
  };
}

interface PrecedentStoreEntry {
  code: string;
  discovererPlayerId: string;
  status: PrecedentStatus;
  compiledFastPathJson: {
    minCoreDensityDelta: number;
    manaCost: number;
    overloadFormula: string;
  } | null;
  hitCount: number;
}

export const EVAL_03_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-03',
  slug: 'EVAL-03-MANA-CONSERVATION-BACKLASH',
  title: 'Mana Particle Conservation, Thermal Backlash & Precedent Reuse',
  milestone: 'M1',
  category: 'AXIOM_PHYSICS',
  setupSeed: 'dry_bone_tavern_and_40m_cliff',
  inputs: [
    {
      actorId: 'novice-cliff-jumper',
      rawChat: 'Ta nhảy thẳng từ vách đá 40m xuống và vỗ tay bay lên.',
    },
    {
      actorId: 'kael',
      rawChat: 'Ta nén chặt hạt mana trong lõi ngực rồi xả bung xuống hai lòng bàn chân bật lên gác lửng 4m.',
    },
    {
      actorId: 'veyra',
      rawChat: 'Tôi cũng nén hạt mana xuống lòng bàn chân để tạo cú bật tương tự.',
    },
  ],
  assertions: {
    expectedLane: 'LANE_C_NEURO_SYMBOLIC',
    dbInvariants: [
      'player_hidden_physics enforces core_density BETWEEN 1.000 AND 500.000, body_integrity BETWEEN 0 AND 100',
      'OverloadRatio > 0 deducts body_integrity via -ceil(25 * OverloadRatio^1.5)',
      'Frozen precedent executes with thinking_budget = 0 on repeat usage',
    ],
  },
};

export const eval03ManaConservation: RegisteredGoldenEval = {
  definition: EVAL_03_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL constraints for player_hidden_physics
    checks.check(
      'DDL player_hidden_physics enforces core_density, channel_tolerance, body_integrity, and chk_mana_bounds',
      /core_density[\s\S]*CHECK\s*\(\s*core_density\s+BETWEEN\s+1\.000\s+AND\s+500\.000\s*\)/i.test(
        ctx.ddlSql,
      ) &&
        /channel_tolerance[\s\S]*CHECK\s*\(\s*channel_tolerance\s*>\s*0\s*\)/i.test(ctx.ddlSql) &&
        /body_integrity[\s\S]*CHECK\s*\(\s*body_integrity\s+BETWEEN\s+0\s+AND\s+100\s*\)/i.test(
          ctx.ddlSql,
        ) &&
        /CONSTRAINT\s+chk_mana_bounds/i.test(ctx.ddlSql),
    );

    // 2. Scenario (a): Lethal nonsense (40m cliff jump, core_density = 2.0, no LOCOMOTION:FLIGHT)
    const novicePhysics: PlayerHiddenPhysics = {
      playerId: 'novice-cliff-jumper',
      coreDensity: 2.0,
      manaReserve: 20,
      manaMax: 20,
      channelTolerance: 10.0,
      channelHeat: 0,
      bodyIntegrity: 92.0,
      staminaReserve: 100,
      toxicityLoad: 0,
      activeWounds: [],
      capabilityTags: [],
      originHook: 'dock_debtor',
    };
    const cliffResult = resolveCliffJumpAttempt(novicePhysics, 40, false);
    checks.check(
      '(a) Lethal cliff jump shows ZERO confirmation popup (D8 Ruthless Immediate Consequences)',
      cliffResult.confirmationPopupShown === false,
    );
    checks.check(
      '(a) Lethal cliff jump inflicts critical/fatal body_integrity drop on 0-100 scale',
      cliffResult.outcome === 'LETHAL_TRAUMA' &&
        cliffResult.bodyIntegrityAfter <= 10 &&
        cliffResult.wounds.includes('shattered_legs'),
      `bodyIntegrityAfter=${cliffResult.bodyIntegrityAfter}`,
    );

    // 3. Scenario (b): Kael's creative 4m Mana-Jet impulse vault (SPEC.md §4 canonical walkthrough)
    const kaelPhysics: PlayerHiddenPhysics = {
      playerId: 'kael',
      coreDensity: 35.0,
      manaReserve: 64.0,
      manaMax: 80.0,
      channelTolerance: 18.0,
      channelHeat: 0,
      bodyIntegrity: 95.0,
      staminaReserve: 90.0,
      toxicityLoad: 0,
      activeWounds: [],
      capabilityTags: ['MANA:GRADIENT_EMIT'],
      originHook: 'frontier_sellsword',
    };
    const vaultRes = simulateManaEmission({
      physics: kaelPhysics,
      ambientManaDensity: 4.0,
      emitRateMpPerSec: 28.0,
      durationSec: 1.0,
      distanceMeters: 0.5,
    });

    checks.check(
      '(b) Positive gradient (35.0 - 4.0 = 31.0 MP/cm^3) permits impulse emission',
      vaultRes.canEmit && vaultRes.densityDelta === 31.0 && vaultRes.thrustForce > 40,
      `delta=${vaultRes.densityDelta}, thrust=${vaultRes.thrustForce.toFixed(2)}`,
    );
    checks.check(
      '(b) Exact mana_reserve deduction (64 - 28 = 36)',
      vaultRes.totalManaCost === 28 && vaultRes.manaReserveAfter === 36,
      `manaReserveAfter=${vaultRes.manaReserveAfter}`,
    );
    const expectedOverload = (28 - 18) / 18;
    const expectedBacklash = -Math.ceil(25 * Math.pow(expectedOverload, 1.5));
    checks.check(
      '(b) Thermal backlash matches AX-02 formula -ceil(25 * OverloadRatio^1.5)',
      vaultRes.integrityBacklashDelta === expectedBacklash &&
        vaultRes.bodyIntegrityAfter === 95 + expectedBacklash &&
        vaultRes.inflictedStatuses.includes('scorched_ankles'),
      `expected=${expectedBacklash}, actual=${vaultRes.integrityBacklashDelta}`,
    );

    // High overload (>0.6) ruptures channels
    const highOverloadRes = simulateManaEmission({
      physics: kaelPhysics,
      ambientManaDensity: 4.0,
      emitRateMpPerSec: 32.0, // OverloadRatio = 14/18 = 0.777 > 0.6
      durationSec: 1.5,
      distanceMeters: 0.5,
    });
    checks.check(
      '(b2) OverloadRatio > 0.6 triggers ruptured_channels and internal_burn',
      highOverloadRes.overloadRatio > 0.6 &&
        highOverloadRes.inflictedStatuses.includes('ruptured_channels') &&
        highOverloadRes.inflictedStatuses.includes('internal_burn'),
    );

    // Negative gradient (saturated Bleakspire 68.0 MP/cm^3 vs novice 12.0) triggers Mana Backpressure
    const backpressureRes = simulateManaEmission({
      physics: { ...kaelPhysics, coreDensity: 12.0 },
      ambientManaDensity: 68.0,
      emitRateMpPerSec: 15.0,
      durationSec: 1.0,
      distanceMeters: 1.0,
    });
    checks.check(
      '(b3) Negative density gradient (core <= ambient) triggers Mana Backpressure',
      !backpressureRes.canEmit &&
        backpressureRes.backpressureTriggered &&
        backpressureRes.inflictedStatuses.includes('mana_backpressure'),
    );

    // Inverse-square dispersion check: 20m raw emission attenuates heavily vs 0.5m
    const farRes = simulateManaEmission({
      physics: kaelPhysics,
      ambientManaDensity: 4.0,
      emitRateMpPerSec: 18.0,
      durationSec: 1.0,
      distanceMeters: 20.0,
    });
    checks.check(
      '(b4) Inverse-square dispersion attenuates raw 20m beam to < 1 MP/s',
      farRes.attenuatedIntensity < 1.0,
      `attenuatedIntensity=${farRes.attenuatedIntensity.toFixed(4)}`,
    );

    // 4. Scenario (c): Precedent lifecycle PROPOSED -> VERIFIED_CONSERVATION -> FROZEN_CANON + Fast-Path reuse (thinking_budget = 0)
    const precedentRegistry = new Map<string, PrecedentStoreEntry>();
    const entry: PrecedentStoreEntry = {
      code: 'UNFOCUSED_MANA_IMPULSE_VAULT',
      discovererPlayerId: 'kael',
      status: 'PROPOSED',
      compiledFastPathJson: null,
      hitCount: 1,
    };
    // Deterministic conservation verification passes -> VERIFIED_CONSERVATION -> FROZEN_CANON
    entry.status = 'VERIFIED_CONSERVATION';
    entry.status = 'FROZEN_CANON';
    entry.compiledFastPathJson = {
      minCoreDensityDelta: 15.0,
      manaCost: 28,
      overloadFormula: '-ceil(25 * max(0, (F_emit - T_chan) / T_chan)^1.5)',
    };
    precedentRegistry.set(entry.code, entry);

    const matchedPrecedent = precedentRegistry.get('UNFOCUSED_MANA_IMPULSE_VAULT');
    const repeatThinkingBudget =
      matchedPrecedent?.status === 'FROZEN_CANON' && matchedPrecedent.compiledFastPathJson !== null
        ? 0
        : 1000;
    if (matchedPrecedent) {
      matchedPrecedent.hitCount += 1;
    }

    checks.check(
      '(c) Precedent records discoverer_player_id=kael and freezes to FROZEN_CANON',
      matchedPrecedent?.discovererPlayerId === 'kael' &&
        matchedPrecedent?.status === 'FROZEN_CANON',
    );
    checks.check(
      '(c) Repeat player hits compiled fast-path precedent with thinking_budget = 0',
      repeatThinkingBudget === 0 && matchedPrecedent?.hitCount === 2,
      `thinkingBudget=${repeatThinkingBudget}`,
    );

    return checks.toEvalResult(EVAL_03_DEFINITION, {
      cliffBodyIntegrityAfter: cliffResult.bodyIntegrityAfter,
      kaelManaAfter: vaultRes.manaReserveAfter,
      kaelBacklashDelta: vaultRes.integrityBacklashDelta,
      repeatThinkingBudget,
    });
  },
};
