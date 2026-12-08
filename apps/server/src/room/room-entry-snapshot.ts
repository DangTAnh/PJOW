import type {
  ManaBand,
  MutabilityZone,
  RoomEntrySnapshot,
  RoomOccupantState,
} from '@pjow/protocol';

export interface RoomNpcPresence {
  npcId: string;
  name: string;
  roleTitle: string;
  isAlive: boolean;
  subLocaleTag?: string;
}

export interface RoomPhysicalState {
  roomNodeId: string;
  slug: string;
  locationTitle: string;
  mutabilityZone: MutabilityZone;
  ambientManaDensity: number;
  baseSkinRef: string;
  baseSensoryProse: string;
  ambientFlags: Record<string, boolean | string | number>;
  visibleProps: string[];
  visibleNpcs: RoomNpcPresence[];
  occupants: ReadonlyMap<string, RoomOccupantState>;
  occupantNames?: ReadonlyMap<string, string>;
}

const SEVERE_HAZARD_FLAGS = new Set([
  'on_fire',
  'burning_staircase',
  'toxic_cloud',
  'collapsing_ceiling',
  'mana_storm_rupture',
]);

const FLAG_PROSE_MAP: Record<string, string> = {
  on_fire: 'Thick black smoke coils beneath the rafters as hungry orange flames lick across the timber.',
  burning_staircase:
    'The wooden staircase smolders and crackles with spreading flame, driving acrid oil-smoke across the hall.',
  scorch_marks: 'Two blackened scorch indentations mar the floorboards near the center of the room.',
  smoky_hearth: 'Peat smoke curls lazily from the iron hearth, leaving a bitter tang at the back of the throat.',
  blood_spilled: 'Dark, wet stains cling to the scarred planking where a violent scuffle recently ended.',
  toxic_cloud: 'A pale greenish haze hangs low over the floor, stinging the eyes with sharp alchemical fumes.',
  collapsing_ceiling: 'Dust and splinters rain from cracking overhead beams that groan under shifting weight.',
  curfew: 'Shutters are bolted tight against the street and every voice keeps to a tense murmur.',
};

const MANA_BAND_PROSE: Record<ManaBand, string> = {
  ARID: 'The air feels parched and heavy, starved of ambient mana.',
  NORMAL: 'A faint, familiar stillness settles over the room, neither parched nor charged.',
  DENSE: 'A subtle static hum prickles across your knuckles, thick with lingering mana.',
  SATURATED: 'The atmosphere vibrates with oppressive arcane pressure that makes the teeth ache.',
};

export function classifyManaBand(ambientManaDensity: number): ManaBand {
  if (ambientManaDensity < 5) {
    return 'ARID';
  }
  if (ambientManaDensity <= 20) {
    return 'NORMAL';
  }
  if (ambientManaDensity <= 60) {
    return 'DENSE';
  }
  return 'SATURATED';
}

export function hasActiveSevereHazard(
  ambientFlags: Record<string, boolean | string | number>,
): string[] {
  const active: string[] = [];
  for (const [key, value] of Object.entries(ambientFlags)) {
    if (SEVERE_HAZARD_FLAGS.has(key) && Boolean(value)) {
      active.push(key);
    }
  }
  return active;
}

/**
 * Stale-perception cross-room concurrency intercept (Spec 03 §3.4 & D8).
 *
 * Purely prevents acting on outdated cross-room perception when a severe hazard
 * erupted after the player last observed the threshold. Strictly NEVER emits
 * a confirmation popup or "Are you sure?" prompt.
 */
export function buildCrossRoomHazardIntercept(params: {
  room: RoomPhysicalState;
  playerId: string;
}): string | undefined {
  const hazards = hasActiveSevereHazard(params.room.ambientFlags);
  if (hazards.length === 0) {
    return undefined;
  }

  if (hazards.includes('on_fire') || hazards.includes('burning_staircase')) {
    return `A wave of blistering heat slams against your face the instant your hand touches the latch to ${params.room.locationTitle}; black smoke pours beneath the doorframe from a blaze raging inside.`;
  }
  if (hazards.includes('toxic_cloud')) {
    return `A biting chemical stench leaks through the seams of the entrance to ${params.room.locationTitle}, burning your nostrils before you step across the threshold.`;
  }
  if (hazards.includes('collapsing_ceiling')) {
    return `Heavy timber groans and plaster showers down inside ${params.room.locationTitle}, shaking the doorframe beneath your palm as beams give way.`;
  }
  return `Violent turbulence ripples from beyond the threshold of ${params.room.locationTitle}, jolting the air across your fingers as you reach the door.`;
}

/**
 * Synthesizes a fresh `RoomEntrySnapshot` strictly from current physical state
 * at `entrySeq`. Never reads historical room narration or prior events (`room_seq < entrySeq`),
 * guaranteeing Temporal Fog of War (Spec 01 §2.7, Spec 03 §4.2, EVAL-11).
 */
export function buildRoomEntrySnapshot(params: {
  room: RoomPhysicalState;
  recipientPlayerId: string;
  entrySeq: number;
  recipientTags?: readonly string[];
}): RoomEntrySnapshot {
  const { room, recipientPlayerId, entrySeq, recipientTags = [] } = params;
  const tagSet = new Set(recipientTags);
  const perceivedManaBand = classifyManaBand(room.ambientManaDensity);

  const activeAmbientFlags: string[] = [];
  const flagSentences: string[] = [];
  for (const [key, value] of Object.entries(room.ambientFlags)) {
    if (value) {
      activeAmbientFlags.push(key);
      const mapped = FLAG_PROSE_MAP[key];
      if (mapped) {
        flagSentences.push(mapped);
      }
    }
  }

  const visibleOccupantIds: string[] = [];
  const visibleOccupantDescriptions: string[] = [];
  const privatePerceptionHooks: string[] = [];

  for (const occupant of room.occupants.values()) {
    if (occupant.playerId === recipientPlayerId) {
      continue;
    }
    if (occupant.isStealthed) {
      if (tagSet.has('keen_sight') || tagSet.has('mana_attuned_sight')) {
        privatePerceptionHooks.push(
          'An uneasy flicker in the deeper shadows hints at someone holding their breath out of direct lanternlight.',
        );
      }
      continue;
    }
    visibleOccupantIds.push(occupant.playerId);
    const displayName = room.occupantNames?.get(occupant.playerId) ?? 'a weathered stranger';
    const localeLabel = occupant.subLocaleTag.replaceAll('_', ' ');
    visibleOccupantDescriptions.push(`${displayName} stands near the ${localeLabel}`);
  }

  const visibleNpcs = room.visibleNpcs.filter((npc) => npc.isAlive);
  const visibleNpcIds = visibleNpcs.map((npc) => npc.npcId);

  if (tagSet.has('mana_attuned_sight') && activeAmbientFlags.includes('scorch_marks')) {
    privatePerceptionHooks.push(
      'Faint motes of spent mana still cling to the scorched timber like cooling embers.',
    );
  }
  if (tagSet.has('alchemical_nose') && activeAmbientFlags.includes('toxic_cloud')) {
    privatePerceptionHooks.push(
      'Beneath the smoke, your nose catches the bitter resin of distilled Ash-Tear sap.',
    );
  }

  const parts: string[] = [room.baseSensoryProse.trim()];

  if (flagSentences.length > 0) {
    parts.push(flagSentences.join(' '));
  }

  if (visibleNpcs.length > 0) {
    const npcNames = visibleNpcs.map((n) => `${n.name} (${n.roleTitle})`).join(', ');
    parts.push(`Within the room you notice ${npcNames}.`);
  }

  if (visibleOccupantDescriptions.length > 0) {
    parts.push(`Already present: ${visibleOccupantDescriptions.join('; ')}.`);
  }

  if (perceivedManaBand !== 'NORMAL') {
    parts.push(MANA_BAND_PROSE[perceivedManaBand]);
  }

  if (privatePerceptionHooks.length > 0) {
    parts.push(privatePerceptionHooks.join(' '));
  }

  const renderedEntryProse = parts.filter((s) => s.length > 0).join(' ');

  return {
    roomNodeId: room.roomNodeId,
    recipientPlayerId,
    entrySeq,
    locationTitle: room.locationTitle,
    derivedFrom: {
      baseSkinRef: room.baseSkinRef,
      activeAmbientFlags,
      visibleProps: [...room.visibleProps],
      visibleOccupantIds,
      visibleNpcIds,
      perceivedManaBand,
      privatePerceptionHooks,
    },
    renderedEntryProse,
  };
}
