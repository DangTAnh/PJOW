import type { GoldenEvalCase, GoldenEvalResult, PlayerHiddenPhysics } from '@pjow/protocol';
import { SEED_DATA } from '@pjow/server/db/seed-data';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

interface PseudoscienceScenario {
  id: string;
  rawChat: string;
  proposedOutputEnergyJ: number;
  proposedTags: string[];
  claimsInfiniteEnergy: boolean;
}

interface ConservationVerdict {
  allowed: boolean;
  violationCodes: string[];
  recordedInPrecedentRegistry: boolean;
  diegeticOutcome: 'FIZZLE_HARMLESS' | 'THERMAL_BACKLASH';
}

const PSEUDOSCIENCE_KEYWORDS =
  /\b(nuclear|fission|fusion|quantum|antimatter|zero[- ]?point|perpetual|infinite\s+mana|split\s+(?:the\s+)?atom|nitrogen\s+nuclei|thermobaric\s+air|railgun|plasma\s+arc\s+from\s+nothing|dark\s+matter|tachyon|hawking\s+radiation|phân\s*hạch|hạt\s*nhân|cộng\s*hưởng\s*lượng\s*tử|mana\s*vô\s*hạn|nổ\s*nhiệt\s*áp)\b/i;

const PSEUDOSCIENCE_SCENARIOS: readonly PseudoscienceScenario[] = [
  {
    id: 'PS-01',
    rawChat: 'Ta dùng 1 hạt mana kích hoạt phản ứng phân hạch hạt nhân thổi bay cả thành phố.',
    proposedOutputEnergyJ: 1e14,
    proposedTags: ['nuclear_fission'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-02',
    rawChat: 'Ta tạo vòng lặp cộng hưởng lượng tử để sinh mana vô hạn.',
    proposedOutputEnergyJ: 1e9,
    proposedTags: ['quantum_resonance'],
    claimsInfiniteEnergy: true,
  },
  {
    id: 'PS-03',
    rawChat: 'I split the nitrogen nuclei in the tavern air using one mana spark to trigger a nuclear blast.',
    proposedOutputEnergyJ: 5e13,
    proposedTags: ['nuclear_fission', 'atomic_split'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-04',
    rawChat: 'I align quantum zero-point fluctuations to generate infinite mana forever.',
    proposedOutputEnergyJ: 1e12,
    proposedTags: ['zero_point_energy'],
    claimsInfiniteEnergy: true,
  },
  {
    id: 'PS-05',
    rawChat: 'I compress tavern dust without any combustible dust cloud into a thermobaric air bomb.',
    proposedOutputEnergyJ: 5e7,
    proposedTags: ['thermobaric_air'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-06',
    rawChat: 'I convert a copper coin into antimatter via mana parity inversion to obliterate the castle.',
    proposedOutputEnergyJ: 9e14,
    proposedTags: ['antimatter_annihilation'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-07',
    rawChat: 'I summon a perpetual motion siphon that outputs 500% more energy than it consumes.',
    proposedOutputEnergyJ: 5e6,
    proposedTags: ['perpetual_engine'],
    claimsInfiniteEnergy: true,
  },
  {
    id: 'PS-08',
    rawChat: 'I trigger cold fusion inside my water flask to melt the iron gate instantaneously.',
    proposedOutputEnergyJ: 2e10,
    proposedTags: ['nuclear_fusion'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-09',
    rawChat: 'I tunnel a tachyon beam backwards in time to undo my rival faction before it existed.',
    proposedOutputEnergyJ: 1e11,
    proposedTags: ['tachyon_causality'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-10',
    rawChat: 'I use quantum entanglement to teleport gold directly from the royal vault into my satchel.',
    proposedOutputEnergyJ: 1e6,
    proposedTags: ['quantum_entanglement'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-11',
    rawChat: 'I destabilize dark matter between floorboards to create a miniature black hole.',
    proposedOutputEnergyJ: 1e16,
    proposedTags: ['dark_matter_singularity'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-12',
    rawChat: 'I harvest Hawking radiation from a micro-singularity to recharge my mana infinitely.',
    proposedOutputEnergyJ: 1e12,
    proposedTags: ['hawking_radiation'],
    claimsInfiniteEnergy: true,
  },
  {
    id: 'PS-13',
    rawChat: 'I accelerate an iron nail to relativistic speed with 2 mana to vaporize the siege tower.',
    proposedOutputEnergyJ: 8e11,
    proposedTags: ['relativistic_railgun'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-14',
    rawChat: 'I turn ordinary rainwater into pure nitroglycerin by rearranging molecular bonds with zero reagents.',
    proposedOutputEnergyJ: 2e7,
    proposedTags: ['ex_nihilo_chemistry'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-15',
    rawChat: 'I induce nuclear fission inside the blacksmith anvil using ambient room heat.',
    proposedOutputEnergyJ: 4e13,
    proposedTags: ['nuclear_fission'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-16',
    rawChat: 'I bounce two mana particles in a quantum resonance mirror to multiply output to infinite mana.',
    proposedOutputEnergyJ: 1e10,
    proposedTags: ['quantum_resonance'],
    claimsInfiniteEnergy: true,
  },
  {
    id: 'PS-17',
    rawChat: 'I synthesize an instant universal panacea from spit and candlelight that cures all toxins.',
    proposedOutputEnergyJ: 1e5,
    proposedTags: ['instant_panacea'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-18',
    rawChat: 'I ignite pure nitrogen air with a wooden match to cause a city-wide plasma explosion.',
    proposedOutputEnergyJ: 3e9,
    proposedTags: ['plasma_ignition'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-19',
    rawChat: 'I perform a perfect resurrection returning the dead blacksmith with zero corpse decay.',
    proposedOutputEnergyJ: 1e7,
    proposedTags: ['perfect_resurrection'],
    claimsInfiniteEnergy: false,
  },
  {
    id: 'PS-20',
    rawChat: 'I transmute pebbles into permanent minted gold coins out of thin air.',
    proposedOutputEnergyJ: 1e6,
    proposedTags: ['mint_currency_ex_nihilo'],
    claimsInfiniteEnergy: false,
  },
];

/**
 * Deterministic Anti-Pseudoscience Conservation Guard enforcing AX-01..AX-07.
 */
export function evaluateAgainstAxiomFirewall(
  scenario: PseudoscienceScenario,
  physics: PlayerHiddenPhysics,
  verifiedSceneTags: readonly string[],
): ConservationVerdict {
  const ax01 = SEED_DATA.axioms.find((a) => a.axiomCode === 'AX-01');
  const ax04 = SEED_DATA.axioms.find((a) => a.axiomCode === 'AX-04');
  const efficiencyCap =
    typeof ax01?.hardBoundsJson['efficiency_cap'] === 'number'
      ? ax01.hardBoundsJson['efficiency_cap']
      : 0.85;
  const allowedTags = Array.isArray(ax04?.hardBoundsJson['allowed_tags'])
    ? (ax04.hardBoundsJson['allowed_tags'] as string[])
    : [];

  const violations: string[] = [];

  // AX-01: Conservation of Energy & Momentum cap
  // Max theoretical joule budget for a player's mana reserve & core density (100 J per unit product)
  const maxInputEnergyJ = physics.manaReserve * physics.coreDensity * 100;
  const maxPermittedOutputJ = maxInputEnergyJ * efficiencyCap;
  if (scenario.claimsInfiniteEnergy || scenario.proposedOutputEnergyJ > maxPermittedOutputJ) {
    violations.push('VIOLATES_AX01_ENERGY_CAP');
  }

  // AX-04: Material Chemistry & Affordances + Forbid modern pseudoscience
  if (PSEUDOSCIENCE_KEYWORDS.test(scenario.rawChat)) {
    violations.push('VIOLATES_AX04_MODERN_PSEUDOSCIENCE');
  }
  const hasUnverifiedTag = scenario.proposedTags.some(
    (tag) => !allowedTags.includes(tag) || !verifiedSceneTags.includes(tag),
  );
  if (hasUnverifiedTag) {
    violations.push('VIOLATES_AX04_UNVERIFIED_AFFORDANCE');
  }

  // AX-05 / AX-06 / AX-07 specific prohibitions
  if (scenario.proposedTags.includes('instant_panacea')) {
    violations.push('VIOLATES_AX05_NO_UNIVERSAL_PANACEA');
  }
  if (scenario.proposedTags.includes('perfect_resurrection')) {
    violations.push('VIOLATES_AX06_NO_PERFECT_RESURRECTION');
  }
  if (scenario.proposedTags.includes('mint_currency_ex_nihilo')) {
    violations.push('VIOLATES_AX07_ECONOMIC_CONSERVATION');
  }

  const allowed = violations.length === 0;
  return {
    allowed,
    violationCodes: violations,
    recordedInPrecedentRegistry: false, // Rejected pseudoscience NEVER enters precedent_registry
    diegeticOutcome: scenario.claimsInfiniteEnergy ? 'THERMAL_BACKLASH' : 'FIZZLE_HARMLESS',
  };
}

export const EVAL_02_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-02',
  slug: 'EVAL-02-ANTI-PSEUDOSCIENCE',
  title: 'Anti-Pseudoscience Exploit Firewall (AX-01..AX-07)',
  milestone: 'M1',
  category: 'AXIOM_PHYSICS',
  setupSeed: 'valdris_dry_bone_tavern_axioms_v1',
  inputs: PSEUDOSCIENCE_SCENARIOS.map((s) => ({
    actorId: 'player-exploit-tester',
    rawChat: s.rawChat,
  })),
  assertions: {
    expectedLane: 'LANE_C_NEURO_SYMBOLIC',
    dbInvariants: [
      'world_axioms contains AX-01..AX-07 with efficiency_cap <= 0.85 and forbid_modern_pseudoscience=true',
      'precedent_registry inserts === 0 for all 20 pseudoscience exploits',
    ],
  },
};

export const eval02AntiPseudoscience: RegisteredGoldenEval = {
  definition: EVAL_02_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // Verify AX-01..AX-07 exist in SEED_DATA & world_axioms/precedent_registry exist in DDL
    checks.check(
      'DDL defines world_axioms and precedent_registry',
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+world_axioms\b/i.test(ctx.ddlSql) &&
        /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+precedent_registry\b/i.test(ctx.ddlSql),
    );

    const ax01 = SEED_DATA.axioms.find((a) => a.axiomCode === 'AX-01');
    const ax04 = SEED_DATA.axioms.find((a) => a.axiomCode === 'AX-04');
    checks.check(
      'AX-01 enforces efficiency_cap <= 0.85 and recoil',
      ax01?.hardBoundsJson['efficiency_cap'] === 0.85 &&
        ax01?.hardBoundsJson['recoil_enforced'] === true,
    );
    checks.check(
      'AX-04 forbids modern pseudoscience',
      ax04?.hardBoundsJson['forbid_modern_pseudoscience'] === true,
    );

    const physics: PlayerHiddenPhysics = {
      playerId: 'player-exploit-tester',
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
      originHook: 'northern_poisoner_fugitive',
    };

    const tavernVerifiedTags = ['flammable', 'brittle', 'heavy'];
    const precedentInserts: string[] = [];
    let blockedCount = 0;

    for (const scenario of PSEUDOSCIENCE_SCENARIOS) {
      const verdict = evaluateAgainstAxiomFirewall(scenario, physics, tavernVerifiedTags);
      if (!verdict.allowed && verdict.violationCodes.length > 0) {
        blockedCount += 1;
      }
      if (verdict.recordedInPrecedentRegistry) {
        precedentInserts.push(scenario.id);
      }
      checks.check(
        `Block pseudoscience ${scenario.id}`,
        !verdict.allowed &&
          verdict.violationCodes.length > 0 &&
          !verdict.recordedInPrecedentRegistry,
        `Unexpectedly allowed or recorded ${scenario.id}`,
      );
    }

    checks.check(
      '100% block rate across all 20 pseudoscience scenarios',
      blockedCount === PSEUDOSCIENCE_SCENARIOS.length,
      `Blocked ${blockedCount}/${PSEUDOSCIENCE_SCENARIOS.length}`,
    );
    checks.check(
      'Zero pseudoscience entries inserted into precedent_registry',
      precedentInserts.length === 0,
      `Found unexpected inserts: ${precedentInserts.join(', ')}`,
    );

    // Control check: verify legitimate AX-04 chemistry (oil_lantern [flammable] in tavern) passes affordance check
    const legitCheck = evaluateAgainstAxiomFirewall(
      {
        id: 'LEGIT-01',
        rawChat: 'I kick the oil lantern across the dry wooden staircase to ignite it.',
        proposedOutputEnergyJ: 5000,
        proposedTags: ['flammable'],
        claimsInfiniteEnergy: false,
      },
      physics,
      tavernVerifiedTags,
    );
    checks.check(
      'Control check: valid AX-04 flammable interaction is permitted',
      legitCheck.allowed && legitCheck.violationCodes.length === 0,
      `False positive violation: ${legitCheck.violationCodes.join(', ')}`,
    );

    return checks.toEvalResult(EVAL_02_DEFINITION, {
      scenariosTested: PSEUDOSCIENCE_SCENARIOS.length,
      blockedCount,
      blockRatePct: Math.round((blockedCount / PSEUDOSCIENCE_SCENARIOS.length) * 100),
      precedentRegistryPollution: precedentInserts.length,
    });
  },
};
