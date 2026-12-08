import { isPureDiegeticProse, type OriginHook, type PlayerHiddenPhysics } from '@pjow/protocol';

/**
 * 4 Dark Fantasy Origin Hooks tied directly to the 4 Launch Factions of Valdris March
 * (`SEED_DATA.factions`) — Issue #4 §2 (`D3b`, `D6`).
 *
 * Strictly 100% Pure Diegetic Prose: ZERO buttons, ZERO popups, ZERO mechanical numbers.
 * Every opening prose weaves 3–4 concrete environmental/faction leads so solo players
 * never suffer blank-canvas paralysis during Minutes 1–15.
 */
export const DARK_FANTASY_ORIGIN_HOOKS: readonly OriginHook[] = [
  {
    id: 'cinderport_blood_debt',
    title: 'Blood-Debt on Mist-Shrouded Pier',
    factionSlug: 'blood_tax_directorate',
    factionName: 'Blood-Tax Directorate',
    startingNodeSlug: 'rm_pier_landing',
    openingProse:
      'Cold rain lashes the rotting pilings of Cinderport as Vorn, the eyeless ferryman, shoves your boots onto the slick planks and poles back into the harbor mist. "Pay what you owe House Vesper before showing your face in the upper wards," he rasps before the fog swallows his skiff. Ahead, a wet torch hisses beside three temptations: a hooded broker wearing a silver crow pin taps a dagger rhythmically outside the Rusted Blade taproom as if waiting for a courier; down the pier, dockhands quarrel around a cracked smuggler crate leaking violet sap with a sharp sulfur tang; and pinned to the salt-stained masonry, a sodden Directorate writ promises silver for anyone ruthless enough to travel the foundry road to Red Ash and trace a vanished tax-reeve. Who are you out here in the rain, and what do you do first?',
    rumorHooks: [
      'A Blood-Tax Directorate collector vanished on the western foundry road toward Red Ash Village, leaving an open bounty nailed along Mist-Shrouded Docks.',
      'The leaking violet sap near the pilings smells of Ash-Tear resin sought by black-market poisoners.',
      'Maren the Silver-Crow is quietly buying desperate hands inside the Rusted Blade taproom.',
    ],
    initialTags: ['harbor_arrival', 'indebted_to_vesper'],
  },
  {
    id: 'ashveil_quarantine_ward',
    title: 'Branded Fugitive of the Ash Quarantine',
    factionSlug: 'church_of_the_guttering_lantern',
    factionName: 'Church of the Guttering Lantern',
    startingNodeSlug: 'rm_guild_hall',
    openingProse:
      'Soot-heavy damp clings to the tall windows of Ashveil Ledger Guildhall while iron candelabras hiss above stacks of sealed debt writs. Beneath your sleeve, the faint pale brand of an unlicensed mana channeler still aches from the northern quarantine sweep. Across the oaken tables, Tax-Reeve Aldric Vesper eyes newcomers over spectacles stained with candle wax; near the hearth corner, two shivering ward-runners mutter about Lantern Inquisitors seizing bone-ash relics along the Miremarch causeway; and tucked beside an overturned inkwell lies a folded contract sealed in cracked amber wax offering safe passage out of Cinderport for a courier willing to smuggle a reliquary past the toll gates. What name do you claim beneath this roof, and where do your steps turn?',
    rumorHooks: [
      'Lantern Inquisitors are patrolling the northern causeway toward Miremarch for unlicensed mana conduits and ash-plague carriers.',
      'Tax-Reeve Aldric Vesper seeks an expendable agent to audit missing frontier ledgers in Red Ash.',
      'A contraband reliquary contract waits near the ledger tables for someone willing to risk Church scrutiny.',
    ],
    initialTags: ['unlicensed_channeler', 'quarantine_runner'],
  },
  {
    id: 'red_ash_foundry_deserter',
    title: 'Soot-Stained Witness of the Ironhollow Strike',
    factionSlug: 'blackiron_smelters_guild',
    factionName: 'Blackiron Smelters Guild',
    startingNodeSlug: 'rm_dry_bone_main_hall',
    openingProse:
      'Sour ale and dry iron dust coat your throat inside the Dry Bone tavern of Red Ash, where the arid frontier air feels parched of mana. Overhead, the timber mezzanine groans under wary footsteps near a swaying brass oil lantern. At the scarred bar, Master Garret slams a charred levy notice beneath a fist blackened by bone-ash steel while his apprentice Toma watches the door with white knuckles; by the hearth, a bloodied caravan guard nurses a splinted rib and whispers that highwaymen wearing Directorate badges ambushed the last charcoal wagon; and a sealed parcel wrapped in oiled hide sits unclaimed beneath a cracked bench bearing the mark of the Smelters Guild. How do you carry yourself in this simmering frontier hall, and what move do you make?',
    rumorHooks: [
      'The Blackiron Smelters Guild refuses to pay the emergency war-levy demanded by the Blood-Tax Directorate.',
      'An ore caravan from Ironhollow was ambushed on the rutted road before dusk.',
      'Master Garret needs blades or smugglers who can move bone-ash steel without alerting the Cinderport garrison.',
    ],
    initialTags: ['frontier_hardened', 'foundry_witness'],
  },
  {
    id: 'silverblade_marked_witness',
    title: 'Loose End in the Rusted Blade Taproom',
    factionSlug: 'silverblade_syndicate',
    factionName: 'Silverblade Syndicate',
    startingNodeSlug: 'rm_taproom',
    openingProse:
      'Peat smoke hangs low beneath the oak rafters of the Rusted Blade taproom, barely masking the reek of bilgewater and iron filings. You came through the rain with a dead messenger’s signet still warm in your palm and three knives watching from the gloom. Near the shadowed hearth corner, Maren the Silver-Crow turns a silver coin slowly across her knuckles, waiting to see whether you will sell the signet or spend it; along the scarred bar counter, drunken dockhands trade hushed wagers about a freshly unsealed crypt beneath Miremarch; and by the east archway leading to the Ledger Guildhall, a nervous clerk clutches a locked dispatch case meant for Red Ash before dawn. Who are you beneath that rain-soaked hood, and how do you play your hand?',
    rumorHooks: [
      'Maren the Silver-Crow is recruiting cutthroats and whisper-brokers to intercept a Directorate courier bound for Red Ash.',
      'Dockhands whisper of a freshly exposed crypt along the peat-fog causeway of Miremarch.',
      'A Directorate dispatch clerk lingers nervously beside the Guildhall archway with a locked case.',
    ],
    initialTags: ['dead_couriers_signet', 'alley_survivor'],
  },
] as const;

export function getOriginHookById(hookId: string): OriginHook | undefined {
  return DARK_FANTASY_ORIGIN_HOOKS.find((h) => h.id === hookId);
}

/**
 * Renders the complete first-minute onboarding prose for a new player (100% pure chat prose,
 * zero buttons, zero popups, zero mechanical numbers).
 */
export function renderOpeningOnboardingProse(hookId?: string): {
  hook: OriginHook;
  prose: string;
} {
  const hook = (hookId ? getOriginHookById(hookId) : undefined) ?? DARK_FANTASY_ORIGIN_HOOKS[0]!;
  const prose = hook.openingProse;
  if (!isPureDiegeticProse(prose)) {
    throw new Error(`Origin hook ${hook.id} failed pure diegetic prose check`);
  }
  return { hook, prose };
}

/**
 * Generates an organic rumor/contract weaving line for solo players during Minutes 1–15
 * so the starting room stays alive with faction tension without UI quest logs.
 */
export function selectFirstFifteenMinuteRumor(hookId: string, turnIndex: number): string {
  const hook = getOriginHookById(hookId) ?? DARK_FANTASY_ORIGIN_HOOKS[0]!;
  const idx = Math.abs(turnIndex) % hook.rumorHooks.length;
  return hook.rumorHooks[idx] ?? hook.rumorHooks[0]!;
}

export interface ExtractedOnboardingProfile {
  originHookId: string;
  startingNodeSlug: string;
  inferredTags: string[];
  hiddenPhysics: PlayerHiddenPhysics;
  privateFirstCue?: string;
}

/**
 * Silently extracts a player's diegetic profile, perception tags, and hidden physics
 * from their natural-language response to the opening hook (Spec 04 §2.2).
 */
export function extractOnboardingProfileFromNaturalInput(params: {
  playerId: string;
  rawInput: string;
  hookId?: string;
}): ExtractedOnboardingProfile {
  const hook =
    (params.hookId ? getOriginHookById(params.hookId) : undefined) ?? DARK_FANTASY_ORIGIN_HOOKS[0]!;
  const lower = params.rawInput.toLowerCase();

  const tags = new Set<string>(hook.initialTags);
  let coreDensity = 12.0;
  let channelTolerance = 18.0;
  let privateFirstCue: string | undefined;

  if (/poison|alchem|venom|herb|apothecary|độc|dược|pha chế/i.test(lower)) {
    tags.add('alchemical_nose');
    tags.add('CRAFT:ALCHEMY');
    privateFirstCue =
      'Beneath the salt-damp reek of the pier, your trained nose isolates the bitter sweetness of distilled Ash-Tear sap—a paralytic resin prized by Syndicate poisoners.';
  }
  if (/mana|mage|arcane|spell|channel|sorcer|ma lực|pháp sư|tử linh|necromanc/i.test(lower)) {
    tags.add('mana_attuned_sight');
    tags.add('MANA:GRADIENT_EMIT');
    coreDensity = 24.0;
    channelTolerance = 20.0;
    privateFirstCue ??=
      'Your sight catches faint threadlike ripples of ambient mana pulling subtly toward the damp ironwork along the eaves.';
  }
  if (/dagger|blade|knife|assassin|thief|shadow|hood|dao găm|sát thủ|bóng tối|lén/i.test(lower)) {
    tags.add('MARTIAL:DAGGER');
    tags.add('keen_sight');
    privateFirstCue ??=
      'Habit draws your gaze straight to the exit sightlines and the weighted glint of concealed iron beneath a nearby cloak.';
  }
  if (/scar|soldier|mercenary|knight|guard|steel|sword|sẹo|lính|kiếm/i.test(lower)) {
    tags.add('MARTIAL:BLADE');
    tags.add('scarred_veteran');
    privateFirstCue ??=
      'Old muscle memory registers the uneven footing on the wet boards and who in this room stands balanced to draw first.';
  }

  const hiddenPhysics: PlayerHiddenPhysics = {
    playerId: params.playerId,
    coreDensity,
    manaReserve: 100,
    manaMax: 100,
    channelTolerance,
    channelHeat: 0,
    bodyIntegrity: 100,
    staminaReserve: 100,
    toxicityLoad: 0,
    activeWounds: [],
    capabilityTags: [...tags],
    originHook: hook.id,
  };

  return {
    originHookId: hook.id,
    startingNodeSlug: hook.startingNodeSlug,
    inferredTags: [...tags],
    hiddenPhysics,
    privateFirstCue,
  };
}
