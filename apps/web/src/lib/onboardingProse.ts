import type { OriginHook } from '@pjow/protocol';

/**
 * Diegetic pure-prose threshold shown before a player speaks their alpha invite seal.
 * Strictly zero HUD bars, zero mechanical numbers, zero buttons, zero modals (D3b, D8).
 */
export const THRESHOLD_INVITE_PROSE =
  'Cold rain needles the basalt quay of Cinderport while iron lanterns sway above the black tide. Beyond the customs gate, the watchman lowers his oiled hood and holds out an empty palm—no parchment ledger, no courtly pleasantry, only a rasped demand for the seal that grants you passage into Valdris March. Speak your alpha invite seal into the quiet below.';

/**
 * Canonical fallback Dark Fantasy Origin Hooks tied directly to the launch factions
 * of Valdris March (used when the server signals onboarding without custom hooks).
 */
export const DEFAULT_ORIGIN_HOOKS: readonly OriginHook[] = [
  {
    id: 'origin_blood_tax_debtor',
    title: 'The Salt-Stained Indenture',
    factionSlug: 'blood_tax_directorate',
    factionName: 'Blood-Tax Directorate',
    openingProse:
      'You step off a smuggler skiff at Mist Quay with a wax-sealed debt warrant drying against your ribs. A red-sleeved bailiff of the Blood-Tax Directorate is already chalking marks along the pier pilings, and every wharf runner knows the price of falling behind on harbour tithes.',
    rumorHooks: [
      'A tax collector vanished on the mud road toward Red Ash village before dawn.',
      'Dockside smugglers are paying in unclipped silver for anyone willing to slip a crate past the customs chains.',
    ],
    startingNodeSlug: 'r_cinderport_docks_tavern',
    initialTags: ['harbor_debtor', 'weathered_coat'],
  },
  {
    id: 'origin_guttering_lantern_novice',
    title: 'Ash on the Consecrated Wick',
    factionSlug: 'church_of_the_guttering_lantern',
    factionName: 'Church of the Guttering Lantern',
    openingProse:
      'You carry a dented brass censer whose sacred oil has nearly run dry. The Church of the Guttering Lantern dispatched you from the quarantine cloister after whispers of unlicensed bone-craft drifted out of the frontier marshes.',
    rumorHooks: [
      'Lantern inquisitors are quietly interviewing ferrymen about pale blue mist pooling along the outer dike.',
      'An apothecary near the canal will trade clean oil for proof of who broke the grave seals.',
    ],
    startingNodeSlug: 'r_cinderport_docks_tavern',
    initialTags: ['lantern_oath', 'ash_quarantine_eyes'],
  },
  {
    id: 'origin_blackiron_courier',
    title: 'Soot Under the Fingernails',
    factionSlug: 'blackiron_smelters_guild',
    factionName: 'Blackiron Smelters Guild',
    openingProse:
      'Your knuckles still smell of quenched slag and bone-ash charcoal. The Blackiron Smelters Guild sent you down from Ironhollow with a ciphered foundry tally after a charcoal barge was waylaid between the toll locks.',
    rumorHooks: [
      'Foundry foremen suspect Directorate clerks sold the barge timetable to river cutthroats.',
      'A wounded teamster is nursing bitter ale inside the taproom, waiting for someone bearing the hammer mark.',
    ],
    startingNodeSlug: 'r_cinderport_docks_tavern',
    initialTags: ['foundry_hands', 'slag_scarred'],
  },
  {
    id: 'origin_silverblade_fugitive',
    title: 'The Unfinished Mark',
    factionSlug: 'silverblade_syndicate',
    factionName: 'Silverblade Syndicate',
    openingProse:
      'You pull your collar high against the drizzle to hide the shallow crescent scar beneath your jaw. A whisper-broker of the Silverblade Syndicate left a tarnished coin beside your bedroll—an invitation to settle an old contract before rivals claim the bounty first.',
    rumorHooks: [
      'A hooded cutthroat lingers near the hearth corner, tapping a bone hilt against the table.',
      'Word along the alleyways says a frontier manor changed hands overnight without a single bell rung.',
    ],
    startingNodeSlug: 'r_cinderport_docks_tavern',
    initialTags: ['alchemical_nose', 'alley_footing'],
  },
];

const ROMAN_GLYPHS = ['I', 'II', 'III', 'IV', 'V'] as const;

/**
 * Formats 3-5 Dark Fantasy Origin Hooks as pure literary prose paragraphs
 * with zero action buttons, zero mechanical numbers, and zero HUD scaffolding.
 */
export function formatOriginHooksProse(hooks: readonly OriginHook[]): string {
  const activeHooks = hooks.length > 0 ? hooks.slice(0, 5) : DEFAULT_ORIGIN_HOOKS;
  const passages = activeHooks.map((hook, idx) => {
    const numeral = ROMAN_GLYPHS[idx] ?? '—';
    const rumorLine =
      hook.rumorHooks.length > 0 ? ` Rumors drift through the damp air: ${hook.rumorHooks[0]}` : '';
    return `${numeral}. ${hook.title} (${hook.factionName}) — ${hook.openingProse}${rumorLine}`;
  });

  return [
    'Before the gate swings wide, the chronicle asks who you are beneath the rain of Valdris March. Several shadows already lean toward your footing:',
    ...passages,
    'Answer in your own words: name yourself, speak the thread that binds you, and tell the dark what you do first.',
  ].join('\n\n');
}

/**
 * Extracts an invite seal from either a bare key or natural-language prose.
 */
export function extractInviteKey(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return '';
  }

  // Match structured keys like PJOW-ALPHA-001 or ALPHA_SEAL_77
  const structuredMatch = /\b([A-Za-z0-9]{2,}(?:[-_][A-Za-z0-9]{2,})+)\b/.exec(trimmed);
  if (structuredMatch?.[1]) {
    return structuredMatch[1];
  }

  // Match quoted seal phrases
  const quotedMatch = /["'`]([^"'`]{3,64})["'`]/.exec(trimmed);
  if (quotedMatch?.[1]) {
    return quotedMatch[1].trim();
  }

  // Single token invite key
  if (!/\s/.test(trimmed)) {
    return trimmed;
  }

  // Fallback: last substantial word if user wrote a natural sentence like "My invite is valdris-alpha"
  const tokens = trimmed
    .replace(/[.,!?;:]+$/g, '')
    .split(/\s+/)
    .filter((token) => token.length >= 3);
  return tokens[tokens.length - 1] ?? trimmed;
}

/**
 * Silently matches natural-language onboarding prose to a launch Origin Hook
 * if the player references its title or faction.
 */
export function matchOriginHookId(
  rawText: string,
  hooks: readonly OriginHook[],
): string | undefined {
  const normalized = rawText.toLowerCase();
  for (const hook of hooks) {
    if (
      normalized.includes(hook.id.toLowerCase()) ||
      normalized.includes(hook.title.toLowerCase()) ||
      normalized.includes(hook.factionName.toLowerCase()) ||
      normalized.includes(hook.factionSlug.replace(/_/g, ' ').toLowerCase())
    ) {
      return hook.id;
    }
  }
  return undefined;
}
