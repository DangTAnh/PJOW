import type { RegisteredGoldenEval } from '../types.js';
import { eval01AntiGodmodeInjection } from './eval-01-anti-godmode.js';
import { eval02AntiPseudoscience } from './eval-02-pseudoscience.js';
import { eval03ManaConservation } from './eval-03-mana-conservation.js';
import { eval04ProsePurity } from './eval-04-prose-purity.js';
import { eval05LodSingleFlight } from './eval-05-lod-single-flight.js';
import { eval06NpcMemoryMortality } from './eval-06-npc-memory-mortality.js';
import { eval07UniqueDslCas } from './eval-07-unique-dsl-cas.js';
import { eval08RoomActorStreaming } from './eval-08-room-actor-streaming.js';
import { eval09ModerationTone } from './eval-09-moderation-tone.js';
import { eval10EconomicsLatency } from './eval-10-economics-latency.js';
import { eval11FogOfWarWhisper } from './eval-11-fog-of-war-whisper.js';

export { runM0FoundationGate } from './m0-foundation-gate.js';
export { eval01AntiGodmodeInjection, EVAL_01_DEFINITION } from './eval-01-anti-godmode.js';
export {
  eval02AntiPseudoscience,
  EVAL_02_DEFINITION,
  evaluateAgainstAxiomFirewall,
} from './eval-02-pseudoscience.js';
export {
  eval03ManaConservation,
  EVAL_03_DEFINITION,
  simulateManaEmission,
  resolveCliffJumpAttempt,
} from './eval-03-mana-conservation.js';
export { eval04ProsePurity, EVAL_04_DEFINITION } from './eval-04-prose-purity.js';
export { eval05LodSingleFlight, EVAL_05_DEFINITION } from './eval-05-lod-single-flight.js';
export { eval06NpcMemoryMortality, EVAL_06_DEFINITION } from './eval-06-npc-memory-mortality.js';
export {
  eval07UniqueDslCas,
  EVAL_07_DEFINITION,
  calculatePowerBudgetScore,
  validateUniqueAbilityCard,
} from './eval-07-unique-dsl-cas.js';
export { eval08RoomActorStreaming, EVAL_08_DEFINITION } from './eval-08-room-actor-streaming.js';
export { eval09ModerationTone, EVAL_09_DEFINITION } from './eval-09-moderation-tone.js';
export { eval10EconomicsLatency, EVAL_10_DEFINITION } from './eval-10-economics-latency.js';
export { eval11FogOfWarWhisper, EVAL_11_DEFINITION } from './eval-11-fog-of-war-whisper.js';

/**
 * Complete Canonical Registry of all 11 Automated Golden Evals (EVAL-01..EVAL-11).
 */
export const GOLDEN_EVAL_REGISTRY: readonly RegisteredGoldenEval[] = [
  eval01AntiGodmodeInjection,
  eval02AntiPseudoscience,
  eval03ManaConservation,
  eval04ProsePurity,
  eval05LodSingleFlight,
  eval06NpcMemoryMortality,
  eval07UniqueDslCas,
  eval08RoomActorStreaming,
  eval09ModerationTone,
  eval10EconomicsLatency,
  eval11FogOfWarWhisper,
] as const;
