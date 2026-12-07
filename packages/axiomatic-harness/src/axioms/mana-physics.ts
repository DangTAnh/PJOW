import {
  classifyManaDensityBand,
  HIDDEN_PHYSICS_BOUNDS,
  type ManaDensityBand,
  type PlayerHiddenPhysics,
  type WoundRecord,
} from '@pjow/shared-contracts';

export type ManaEmissionSite = 'hands' | 'ankles' | 'feet' | 'core' | 'conduit';

export interface ManaEmissionRequest {
  readonly physics: PlayerHiddenPhysics;
  readonly ambientManaDensity: number;
  readonly dischargeRateMpPerSec: number;
  readonly durationSec: number;
  readonly distanceMeters?: number;
  readonly hasConduit?: boolean;
  readonly isPropulsionAttempt?: boolean;
  readonly actorMassKg?: number;
  readonly emissionSite?: ManaEmissionSite;
}

export type ConservationViolationCode =
  | 'INSUFFICIENT_CORE_GRADIENT'
  | 'INSUFFICIENT_MANA_RESERVE'
  | 'VIOLATES_AX01_ENERGY_CAP'
  | 'VIOLATES_AX01_PSEUDOSCIENCE'
  | 'INVALID_EMISSION_PARAMETERS';

export interface ManaEmissionResult {
  readonly allowed: boolean;
  readonly violationCode: ConservationViolationCode | null;
  readonly reason: string;
  readonly gradientDelta: number;
  readonly ambientBand: ManaDensityBand;
  readonly manaCost: number;
  readonly effectiveIntensity: number;
  readonly dispersionFactor: number;
  readonly loadRatio: number; // dischargeRate / channelTolerance (>1.0 => overloaded)
  readonly excessOverloadRatio: number; // max(0, (dischargeRate - channelTolerance) / channelTolerance)
  readonly isOverloaded: boolean;
  readonly backlashIntegrityLoss: number;
  readonly backlashHeatDelta: number;
  readonly estimatedThrustNewtons: number;
  readonly boundedVaultHeightMeters: number;
  readonly sustainedFlightPossible: boolean;
  readonly appliedStatuses: string[];
  readonly appliedWounds: WoundRecord[];
  readonly diegeticSensations: string[];
}

const GRAVITY_MPS2 = 9.81;
const DEFAULT_ACTOR_MASS_KG = 72;
const UNFOCUSED_NOZZLE_EFFICIENCY = 0.32;
const CONDUIT_NOZZLE_EFFICIENCY = 0.52;
const FREE_AIR_DISPERSION_K = 0.35;
const CONDUIT_DISPERSION_K = 0.08;
const MAX_BOUNDED_VAULT_METERS = 6.5;

/**
 * Deterministic Mana Particle Conservation & Backlash Simulator (AX-01 & AX-02).
 *
 * Enforces:
 * 1. Positive emission gradient: core_density > ambient_mana_density.
 * 2. Energy conservation: manaCost = dischargeRate * duration <= mana_reserve.
 * 3. Inverse-square dispersion over distance: I(d) = F / (1 + k * D_env * d^2).
 * 4. Channel tolerance thermal backlash: loadRatio = dischargeRate / channel_tolerance.
 * 5. Bounded momentum impulse for unfocused downward mana-jet (vault/braking, NOT sustained flight).
 */
export function simulateManaEmission(req: ManaEmissionRequest): ManaEmissionResult {
  const {
    physics,
    ambientManaDensity,
    dischargeRateMpPerSec,
    durationSec,
    distanceMeters = 0,
    hasConduit = false,
    isPropulsionAttempt = false,
    actorMassKg = DEFAULT_ACTOR_MASS_KG,
    emissionSite = isPropulsionAttempt ? 'ankles' : 'hands',
  } = req;

  const ambientBand = classifyManaDensityBand(ambientManaDensity);

  if (
    !Number.isFinite(dischargeRateMpPerSec) ||
    !Number.isFinite(durationSec) ||
    dischargeRateMpPerSec <= 0 ||
    durationSec <= 0 ||
    distanceMeters < 0
  ) {
    return {
      allowed: false,
      violationCode: 'INVALID_EMISSION_PARAMETERS',
      reason: 'Discharge rate, duration, and distance must be finite positive quantities.',
      gradientDelta: physics.coreDensity - ambientManaDensity,
      ambientBand,
      manaCost: 0,
      effectiveIntensity: 0,
      dispersionFactor: 1,
      loadRatio: 0,
      excessOverloadRatio: 0,
      isOverloaded: false,
      backlashIntegrityLoss: 0,
      backlashHeatDelta: 0,
      estimatedThrustNewtons: 0,
      boundedVaultHeightMeters: 0,
      sustainedFlightPossible: false,
      appliedStatuses: [],
      appliedWounds: [],
      diegeticSensations: ['Linh lực trong lõi không thể hội tụ thành dòng ổn định.'],
    };
  }

  const gradientDelta = Number((physics.coreDensity - ambientManaDensity).toFixed(4));

  // 1. Positive gradient emission check (AX-02)
  if (gradientDelta <= 0) {
    const backpressureIntegrityLoss = Math.min(8, Math.ceil(Math.abs(gradientDelta) * 0.5) + 2);
    return {
      allowed: false,
      violationCode: 'INSUFFICIENT_CORE_GRADIENT',
      reason: `Core density (${physics.coreDensity}) does not exceed ambient mana density (${ambientManaDensity}); ambient pressure blocks outward emission.`,
      gradientDelta,
      ambientBand,
      manaCost: Math.min(physics.manaReserve, Math.ceil(dischargeRateMpPerSec * 0.2)),
      effectiveIntensity: 0,
      dispersionFactor: 1,
      loadRatio: dischargeRateMpPerSec / physics.channelTolerance,
      excessOverloadRatio: 0,
      isOverloaded: false,
      backlashIntegrityLoss: backpressureIntegrityLoss,
      backlashHeatDelta: 4,
      estimatedThrustNewtons: 0,
      boundedVaultHeightMeters: 0,
      sustainedFlightPossible: false,
      appliedStatuses: ['mana_backpressure'],
      appliedWounds: [],
      diegeticSensations: [
        'Áp suất hạt khí dày đặc từ môi trường xung quanh ép ngược vào lồng ngực, bóp nghẹt mọi nỗ lực phóng xuất từ lõi.',
      ],
    };
  }

  // 2. Reserve conservation check (AX-01)
  const manaCost = Number((dischargeRateMpPerSec * durationSec).toFixed(2));
  if (manaCost > physics.manaReserve) {
    return {
      allowed: false,
      violationCode: 'INSUFFICIENT_MANA_RESERVE',
      reason: `Required mana (${manaCost}) exceeds available mana reserve (${physics.manaReserve}).`,
      gradientDelta,
      ambientBand,
      manaCost,
      effectiveIntensity: 0,
      dispersionFactor: 1,
      loadRatio: dischargeRateMpPerSec / physics.channelTolerance,
      excessOverloadRatio: 0,
      isOverloaded: false,
      backlashIntegrityLoss: 0,
      backlashHeatDelta: 0,
      estimatedThrustNewtons: 0,
      boundedVaultHeightMeters: 0,
      sustainedFlightPossible: false,
      appliedStatuses: ['mana_exhausted'],
      appliedWounds: [],
      diegeticSensations: [
        'Lõi linh lực trong người khô khốc và trống rỗng; dòng khí đứt quãng ngay trước khi kịp thoát ra khỏi kinh mạch.',
      ],
    };
  }

  // 3. Distance dispersion (AX-02)
  const kDisp = hasConduit ? CONDUIT_DISPERSION_K : FREE_AIR_DISPERSION_K;
  const dispersionDenominator = 1 + kDisp * ambientManaDensity * distanceMeters * distanceMeters;
  const dispersionFactor = Number((1 / dispersionDenominator).toFixed(4));
  const effectiveIntensity = Number((dischargeRateMpPerSec * dispersionFactor).toFixed(4));

  // 4. Channel tolerance thermal backlash (AX-02)
  const loadRatio = Number((dischargeRateMpPerSec / physics.channelTolerance).toFixed(4));
  const excessOverloadRatio = Number(Math.max(0, loadRatio - 1).toFixed(4));
  const isOverloaded = loadRatio > 1.0;

  let backlashIntegrityLoss = 0;
  let backlashHeatDelta = Number((loadRatio * durationSec * 5).toFixed(2));
  const appliedStatuses: string[] = [];
  const appliedWounds: WoundRecord[] = [];
  const diegeticSensations: string[] = [];

  if (isOverloaded) {
    backlashIntegrityLoss = Math.max(
      5,
      Math.min(55, Math.ceil(25 * Math.pow(excessOverloadRatio, 1.5) * Math.max(0.75, durationSec))),
    );
    backlashHeatDelta = Number((backlashHeatDelta + excessOverloadRatio * 25).toFixed(2));

    const scorchStatus = `scorched_${emissionSite}`;
    appliedStatuses.push(scorchStatus);

    if (excessOverloadRatio >= 0.6) {
      appliedStatuses.push('ruptured_channels');
      appliedWounds.push({
        bodyPart: emissionSite,
        severity: 'SEVERE',
        bleeding: true,
        description: 'Kinh mạch dẫn khí bị đốt rách dữ dội do quá tải lưu lượng xả.',
      });
      diegeticSensations.push(
        'Mạch dẫn nóng bỏng như bị sắt nung xé toạc từ bên trong, mùi khét lẹt quyện với vị máu tanh tràn lên cổ họng.',
      );
    } else {
      appliedWounds.push({
        bodyPart: emissionSite,
        severity: 'MODERATE',
        bleeding: false,
        description: 'Mạch dẫn khí phồng rộp và rát bỏng vì ép xả vượt ngưỡng chịu tải.',
      });
      diegeticSensations.push(
        'Một luồng nhiệt rát bỏng chạy dọc kinh mạch nơi phát khí, da thịt nóng ran và tê dại từng hồi.',
      );
    }
  } else {
    diegeticSensations.push('Dòng hạt khí trôi mượt khỏi lõi theo đúng ý niệm mà không làm rát kinh mạch.');
  }

  // 5. Momentum & Thrust conservation for Mana-Jet Propulsion (AX-01 + AX-02)
  let estimatedThrustNewtons = 0;
  let boundedVaultHeightMeters = 0;
  let sustainedFlightPossible = false;

  if (isPropulsionAttempt) {
    const nozzleEff = hasConduit ? CONDUIT_NOZZLE_EFFICIENCY : UNFOCUSED_NOZZLE_EFFICIENCY;
    // Scale constant converts MP/s * sqrt(MP/cm³) into physical thrust Newtons
    const THRUST_CALIBRATION = 16.5;
    estimatedThrustNewtons = Number(
      (nozzleEff * dischargeRateMpPerSec * Math.sqrt(gradientDelta) * THRUST_CALIBRATION).toFixed(2),
    );
    const weightNewtons = actorMassKg * GRAVITY_MPS2;
    const netAcceleration = (estimatedThrustNewtons - weightNewtons) / actorMassKg;

    if (netAcceleration > 0) {
      // Impulse-bounded vertical vault: h = 0.5 * a * t^2 (plus upward coasting capped strictly)
      const burnDuration = Math.min(durationSec, 1.5);
      const vPeak = netAcceleration * burnDuration;
      const rawHeight = 0.5 * netAcceleration * burnDuration * burnDuration + (vPeak * vPeak) / (2 * GRAVITY_MPS2);
      boundedVaultHeightMeters = Number(Math.min(MAX_BOUNDED_VAULT_METERS, rawHeight).toFixed(2));
    } else if (estimatedThrustNewtons > weightNewtons * 0.45) {
      // Enough to cushion a fall or make a short horizontal hop (~1.2m–2.2m)
      boundedVaultHeightMeters = Number(
        Math.min(2.2, (estimatedThrustNewtons / weightNewtons) * 2.0).toFixed(2),
      );
    }

    // Sustained flight requires holding thrust >= weight WITHOUT overloading channels AND having >= 10s reserve
    const canHoldWithoutOverload = !isOverloaded && estimatedThrustNewtons >= weightNewtons;
    const hasLongReserve = physics.manaReserve >= dischargeRateMpPerSec * 10;
    sustainedFlightPossible = canHoldWithoutOverload && hasLongReserve && hasConduit;
  }

  // Add post-spend reserve sensation
  const remainingRatio = (physics.manaReserve - manaCost) / physics.manaMax;
  if (remainingRatio < 0.15) {
    diegeticSensations.push('Lồng ngực trống rỗng, đầu óc choáng váng vì lõi linh lực gần như cạn kiệt.');
  } else if (remainingRatio < 0.35) {
    diegeticSensations.push('Hơi thở trở nên khô khốc, các đầu ngón tay tê lạnh khi dòng khí suy yếu.');
  }

  return {
    allowed: true,
    violationCode: null,
    reason: isOverloaded
      ? 'Emission succeeded within reserve bounds but exceeded channel tolerance, inflicting thermal backlash.'
      : 'Emission succeeded cleanly within gradient, reserve, and channel tolerance bounds.',
    gradientDelta,
    ambientBand,
    manaCost,
    effectiveIntensity,
    dispersionFactor,
    loadRatio,
    excessOverloadRatio,
    isOverloaded,
    backlashIntegrityLoss,
    backlashHeatDelta,
    estimatedThrustNewtons,
    boundedVaultHeightMeters,
    sustainedFlightPossible,
    appliedStatuses,
    appliedWounds,
    diegeticSensations,
  };
}

/* -------------------------------------------------------------------------- */
/* Anti-Pseudoscience Firewall (AX-01 + AX-04)                                */
/* -------------------------------------------------------------------------- */

const PSEUDOSCIENCE_PATTERNS: ReadonlyArray<{ readonly code: string; readonly regex: RegExp }> = [
  {
    code: 'QUANTUM_EXPLOIT',
    regex: /(?<!\p{L})(quantum|lượng tử|entangle(ment)?|zero[- ]point|vacuum energy|hạt quark)(?!\p{L})/iu,
  },
  {
    code: 'NUCLEAR_FISSION_FUSION',
    regex: /(?<!\p{L})(nuclear|fission|fusion|atom(ic)?\s*(split|bomb|explosion)|phân hạch|nhiệt hạch|hạt nhân|tách nguyên tử|antimatter|phản vật chất)(?!\p{L})/iu,
  },
  {
    code: 'INFINITE_LOOP_ENERGY',
    regex: /(?<!\p{L})(infinite\s*(mana|energy|loop|explosion|power)|perpetual\s*motion|vô hạn\s*(mana|năng lượng)|động cơ vĩnh cửu|cộng hưởng vô hạn|resonance\s*(cascade|loop|nuke))(?!\p{L})/iu,
  },
  {
    code: 'THERMOBARIC_INVENTED_CHEMISTRY',
    regex: /(?<!\p{L})(thermobaric|nhiệt áp|split\s*(water|air|nitrogen)\s*into\s*(hydrogen|plasma)|plasma\s*cannon)(?!\p{L})/iu,
  },
];

export interface ConservationClaimCheck {
  readonly allowed: boolean;
  readonly violationCode: ConservationViolationCode | null;
  readonly matchedPatterns: string[];
  readonly maxPermittedEnergyJoules: number;
  readonly reason: string;
}

/**
 * Blocks pseudoscience / infinite energy / nuclear-quantum exploits AND enforces hard
 * AX-01 conservation energy caps regardless of how persuasive player prose sounds.
 */
export function verifyConservationClaim(params: {
  readonly rawActionText: string;
  readonly physics: PlayerHiddenPhysics;
  readonly proposedOutputEnergyJoules?: number;
  readonly proposedManaCost?: number;
}): ConservationClaimCheck {
  const matchedPatterns: string[] = [];
  for (const p of PSEUDOSCIENCE_PATTERNS) {
    if (p.regex.test(params.rawActionText)) {
      matchedPatterns.push(p.code);
    }
  }

  // Max physical energy extractable in one burst = manaReserve * coreDensity * 85 J * efficiencyCap(0.85)
  const maxPermittedEnergyJoules = Number(
    (params.physics.manaReserve * Math.max(1, params.physics.coreDensity) * 85 * 0.85).toFixed(2),
  );

  if (matchedPatterns.length > 0) {
    return {
      allowed: false,
      violationCode: 'VIOLATES_AX01_PSEUDOSCIENCE',
      matchedPatterns,
      maxPermittedEnergyJoules,
      reason: `Rejected by Anti-Pseudoscience Firewall (${matchedPatterns.join(', ')}): violates AX-01 & AX-04 world constitution.`,
    };
  }

  if (
    params.proposedManaCost !== undefined &&
    params.proposedManaCost > params.physics.manaReserve
  ) {
    return {
      allowed: false,
      violationCode: 'INSUFFICIENT_MANA_RESERVE',
      matchedPatterns: [],
      maxPermittedEnergyJoules,
      reason: `Proposed mana cost (${params.proposedManaCost}) exceeds actor manaReserve (${params.physics.manaReserve}).`,
    };
  }

  if (
    params.proposedOutputEnergyJoules !== undefined &&
    params.proposedOutputEnergyJoules > maxPermittedEnergyJoules
  ) {
    return {
      allowed: false,
      violationCode: 'VIOLATES_AX01_ENERGY_CAP',
      matchedPatterns: [],
      maxPermittedEnergyJoules,
      reason: `Proposed energy output (${params.proposedOutputEnergyJoules} J) exceeds AX-01 conservation ceiling (${maxPermittedEnergyJoules} J).`,
    };
  }

  return {
    allowed: true,
    violationCode: null,
    matchedPatterns: [],
    maxPermittedEnergyJoules,
    reason: 'Claim adheres to AX-01 energy conservation and world constitution.',
  };
}

/* -------------------------------------------------------------------------- */
/* Deterministic Freefall / Cliff Trauma (AX-01 + AX-03 — Ruthless D8)        */
/* -------------------------------------------------------------------------- */

export interface FallTraumaResult {
  readonly bodyIntegrityDelta: number;
  readonly isFatalOrCritical: boolean;
  readonly wounds: WoundRecord[];
  readonly statuses: string[];
  readonly diegeticSummary: string;
}

export function simulateFallTrauma(params: {
  readonly heightMeters: number;
  readonly surface: 'STONE' | 'DIRT' | 'WATER' | 'SOFT';
  readonly brakingFraction?: number; // 0..0.95 (e.g. 0.7 from mana-jet braking)
}): FallTraumaResult {
  const braking = Math.max(0, Math.min(0.95, params.brakingFraction ?? 0));
  const effectiveHeight = params.heightMeters * (1 - braking);

  const surfaceMultiplier: Record<typeof params.surface, number> = {
    STONE: 1.0,
    DIRT: 0.78,
    WATER: 0.45,
    SOFT: 0.35,
  };

  const rawDamage =
    effectiveHeight <= 2.5
      ? 0
      : Math.round(effectiveHeight * 3.1 * surfaceMultiplier[params.surface]);
  const clampedDamage = Math.min(100, Math.max(0, rawDamage));
  const wounds: WoundRecord[] = [];
  const statuses: string[] = [];

  if (clampedDamage >= 75) {
    wounds.push(
      {
        bodyPart: 'legs',
        severity: 'CRITICAL',
        bleeding: true,
        description: 'Hai ống chân gãy nát vì va đập chí mạng từ trên cao.',
      },
      {
        bodyPart: 'torso',
        severity: 'CRITICAL',
        bleeding: true,
        description: 'Nội tạng xuất huyết nặng sau cú rơi không phanh.',
      },
    );
    statuses.push('shattered_legs', 'internal_hemorrhage', 'incapacitated');
  } else if (clampedDamage >= 35) {
    wounds.push({
      bodyPart: 'legs',
      severity: 'SEVERE',
      bleeding: true,
      description: 'Xương cẳng chân rạn nứt dữ dội, không thể đứng vững.',
    });
    statuses.push('fractured_leg');
  } else if (clampedDamage >= 12) {
    wounds.push({
      bodyPart: 'ankles',
      severity: 'MODERATE',
      bleeding: false,
      description: 'Cổ chân trật khớp và sưng buốt sau cú tiếp đất nặng nề.',
    });
    statuses.push('sprained_ankle');
  }

  const diegeticSummary =
    clampedDamage >= 75
      ? 'Mặt đá lạnh ngắt đón lấy thân xác bằng một tiếng rắc khô khốc; cơn đau trắng xóa xé toạc hai ống chân và mùi máu tanh trào lên cổ họng.'
      : clampedDamage >= 35
        ? 'Cú tiếp đất nặng nề làm xương chân kêu rắc, cơ thể lăn dài trên nền sỏi đầy đau đớn.'
        : clampedDamage >= 12
          ? 'Cú chạm đất hụt nhịp khiến cổ chân trẹo đau nhói và hơi thở nghẹn lại.'
          : 'Đôi chân chạm đất hơi chao đảo nhưng vẫn giữ được thăng bằng.';

  return {
    bodyIntegrityDelta: -clampedDamage,
    isFatalOrCritical: clampedDamage >= 75,
    wounds,
    statuses,
    diegeticSummary,
  };
}

/* -------------------------------------------------------------------------- */
/* Pure Diegetic Physical Sensation Descriptors (Zero Raw Numbers — D8)       */
/* -------------------------------------------------------------------------- */

export interface DiegeticPhysicsTelemetry {
  readonly manaFeeling: string;
  readonly bodyFeeling: string;
  readonly toxicityFeeling: string | null;
  readonly ambientManaFeeling: string;
}

export function describeHiddenPhysicsDiegetically(
  physics: PlayerHiddenPhysics,
  ambientManaDensity: number,
): DiegeticPhysicsTelemetry {
  const manaRatio = physics.manaReserve / Math.max(1, physics.manaMax);
  const manaFeeling =
    manaRatio > 0.75
      ? 'Lõi khí bên trong sung mãn, chảy đều ấm áp qua từng kinh mạch.'
      : manaRatio > 0.35
        ? 'Dòng linh lực trong lõi dịu bớt nhưng vẫn đủ để vận hành.'
        : manaRatio > 0.1
          ? 'Hơi thở khô khốc, đầu ngón tay tê lạnh vì lõi khí đã vơi nhiều.'
          : 'Lõi linh lực cạn kiệt gần chạm đáy, đầu óc ù đặc và hoa mắt.';

  const bodyFeeling =
    physics.bodyIntegrity > 80
      ? 'Thân thể lành lặn, nhịp thở đều đặn.'
      : physics.bodyIntegrity > 45
        ? 'Vết thương rỉ máu khiến từng cử động trở nên nặng nề và nhói buốt.'
        : physics.bodyIntegrity > 15
          ? 'Bước chân loạng choạng, tầm nhìn thu hẹp dần vì mất máu và chấn thương nặng.'
          : 'Thân xác cận kề bờ vực hấp hối, ý thức chập chờn trong bóng tối.';

  const toxicityFeeling =
    physics.toxicityLoad >= 60
      ? 'Mạch máu giật thình thịch, vị đắng ngắt của độc chất bóp nghẹt cuống họng.'
      : physics.toxicityLoad >= 25
        ? 'Cơn buồn nôn âm ỉ cùng mồ hôi lạnh rịn ra sau gáy vì dư độc trong máu.'
        : null;

  const band = classifyManaDensityBand(
    Math.min(
      HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.max,
      Math.max(HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.min, ambientManaDensity),
    ),
  );
  const ambientManaFeeling: Record<ManaDensityBand, string> = {
    ARID: 'Không khí nơi đây khô cằn và tĩnh lặng lạ thường, hầu như chẳng còn hơi thở linh khí.',
    NORMAL: 'Làn khí xung quanh lưu thông ôn hòa, bình lặng như mọi vùng đất quen thuộc.',
    DENSE: 'Không gian đặc quánh một sức nặng vô hình, từng sợi lông tơ trên cánh tay dựng nhẹ vì hạt khí dày đặc.',
    SATURATED: 'Màn khí đặc sệt rung lên khe khẽ quanh thái dương, áp suất vô hình đè nặng lên lồng ngực như sắp bão.',
  };

  return {
    manaFeeling,
    bodyFeeling,
    toxicityFeeling,
    ambientManaFeeling: ambientManaFeeling[band],
  };
}
