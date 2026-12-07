import {
  HIDDEN_PHYSICS_BOUNDS,
  RoomEntrySnapshotSchema,
  classifyManaDensityBand,
  type NpcRecord,
  type PlayerRecord,
  type RoomEntrySnapshot,
  type WorldNode,
} from '@pjow/shared-contracts';
import { describeManaBandDiegetically } from '../lod/ltree.js';

export interface RoomEntrySnapshotInput {
  roomNode: WorldNode;
  recipientPlayer: PlayerRecord;
  presentPlayers: PlayerRecord[];
  presentNpcs: NpcRecord[];
  /** Entity IDs (players or NPCs) currently stealthed against the recipient's perception. */
  stealthedAgainstRecipientIds?: ReadonlySet<string> | string[];
  /** Optional recipient perception score (0..100) for subtle dark-fantasy cues. */
  recipientPerceptionScore?: number;
  /** Optional sub-locale whisper clusters currently active in the room (never reveals content!). */
  activeWhisperGroups?: Array<{
    subLocaleTag: string;
    participantIds: string[];
  }>;
}

function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const val = record[key];
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

const AMBIENT_FLAG_PROSE: Record<string, string> = {
  SCORCHED_PILLAR: 'A charred timber pillar still radiates bitter heat and curls of gray soot.',
  LINGERING_OZONE_SMELL: 'A sharp metallic tang of freshly discharged mana hangs low beneath the rafters.',
  BLOOD_ON_FLOOR: 'Dark, tacky streaks of blood smear the flagstones.',
  SMOLDERING_FIRE: 'Orange embers crackle greedily along splintered wood, thickening the air with smoke.',
  BROKEN_FURNITURE: 'Overturned benches and shattered earthenware litter the floor.',
  BARRICADED_DOOR: 'Heavy beams have been jammed hastily against the doorframe.',
};

function renderAmbientFlagDiegetically(flagKey: string, value: unknown): string | null {
  if (value === false || value === null || value === undefined || value === 0) return null;
  const known = AMBIENT_FLAG_PROSE[flagKey];
  if (known) return known;
  // Convert snake_case / SCREAMING_SNAKE_CASE into pure prose without leaking raw numbers or tags
  const cleanWords = flagKey
    .replace(/[0-9]+/g, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .trim();
  if (cleanWords.length === 0) return null;
  return `Signs of ${cleanWords} mark the chamber.`;
}

/**
 * Builds a Temporal Fog-of-War compliant RoomEntrySnapshot (Spec §2.7, D3, D8, D9):
 * - Binds `entrySeq = roomNode.roomSeq` (persisted to `players.joined_room_seq`).
 * - Accepts NO prior transcript or event history (`room_seq < entrySeq` is structurally unreachable).
 * - Filters out stealthed players and NPCs not perceived by the arriving player.
 * - Translates ambient_mana_density purely into Dark Fantasy diegetic prose (ZERO raw numbers).
 */
export class RoomEntrySnapshotBuilder {
  build(input: RoomEntrySnapshotInput): RoomEntrySnapshot {
    const { roomNode, recipientPlayer, presentPlayers, presentNpcs } = input;
    const stealthedSet =
      input.stealthedAgainstRecipientIds instanceof Set
        ? input.stealthedAgainstRecipientIds
        : new Set(input.stealthedAgainstRecipientIds ?? []);
    const perception = input.recipientPerceptionScore ?? 50;

    // Effective ambient mana density including any transient local delta (clamped to canonical bounds)
    const transientDelta =
      typeof roomNode.skeletonJson.transientManaDelta === 'number'
        ? roomNode.skeletonJson.transientManaDelta
        : 0;
    const effectiveMana = Math.max(
      HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.min,
      Math.min(
        HIDDEN_PHYSICS_BOUNDS.ambientManaDensity.max,
        roomNode.ambientManaDensity + transientDelta,
      ),
    );
    const perceivedManaBand = classifyManaDensityBand(effectiveMana);

    // Filter visible occupants (exclude recipient themselves and any stealthed entities)
    const visiblePlayers = presentPlayers.filter(
      (p) => p.id !== recipientPlayer.id && p.isAlive && !stealthedSet.has(p.id),
    );
    const visibleNpcs = presentNpcs.filter(
      (n) => n.isAlive && !stealthedSet.has(n.id),
    );

    const activeAmbientFlags: string[] = [];
    const ambientDescriptions: string[] = [];
    for (const [key, val] of Object.entries(roomNode.ambientFlagsJson)) {
      if (val === false || val === null || val === undefined || val === 0) continue;
      activeAmbientFlags.push(key);
      const line = renderAmbientFlagDiegetically(key, val);
      if (line) ambientDescriptions.push(line);
    }

    const visibleProps = readStringArray(roomNode.skinJson, 'visibleProps');
    const sensoryBaseline =
      typeof roomNode.skinJson.sensoryBaseline === 'string' &&
      roomNode.skinJson.sensoryBaseline.trim().length > 0
        ? roomNode.skinJson.sensoryBaseline.trim()
        : typeof roomNode.skinJson.canonicalSummary === 'string' &&
            roomNode.skinJson.canonicalSummary.trim().length > 0
          ? roomNode.skinJson.canonicalSummary.trim()
          : `You step across the threshold of ${roomNode.name}.`;

    const privatePerceptionHooks: string[] = [];
    if (perception >= 65 && Math.abs(transientDelta) >= 5) {
      privatePerceptionHooks.push(
        'Your senses catch an unsteady wake in the ambient currents—someone forced mana here only moments ago.',
      );
    }

    for (const group of input.activeWhisperGroups ?? []) {
      const visibleMembers = group.participantIds.filter(
        (id) => id !== recipientPlayer.id && !stealthedSet.has(id),
      );
      if (visibleMembers.length >= 2 && perception >= 55) {
        privatePerceptionHooks.push(
          'In a shadowed corner, hushed figures lean close over muted murmurs whose words remain lost beneath the room’s hush.',
        );
      }
    }

    // Assemble 100% Pure Diegetic Prose (ZERO raw numbers, ZERO pre-entry history)
    const paragraphs: string[] = [
      sensoryBaseline,
      describeManaBandDiegetically(perceivedManaBand),
    ];

    if (ambientDescriptions.length > 0) {
      paragraphs.push(ambientDescriptions.join(' '));
    }

    const occupantNames = [
      ...visiblePlayers.map((p) => p.characterName),
      ...visibleNpcs.map((n) => `${n.name} (${n.roleTitle})`),
    ];
    if (occupantNames.length > 0) {
      paragraphs.push(`Within view stand ${occupantNames.join(', ')}.`);
    } else {
      paragraphs.push('No other soul stands openly in view.');
    }

    if (privatePerceptionHooks.length > 0) {
      paragraphs.push(privatePerceptionHooks.join(' '));
    }

    return RoomEntrySnapshotSchema.parse({
      roomNodeId: roomNode.id,
      recipientPlayerId: recipientPlayer.id,
      entrySeq: roomNode.roomSeq,
      derivedFrom: {
        baseSkinRef: `${roomNode.id}@epoch${roomNode.roomEpoch}`,
        activeAmbientFlags,
        visibleProps,
        visibleOccupantIds: visiblePlayers.map((p) => p.id),
        visibleNpcIds: visibleNpcs.map((n) => n.id),
        perceivedManaBand,
        privatePerceptionHooks,
      },
      renderedEntryProse: paragraphs.join('\n\n'),
    });
  }
}
