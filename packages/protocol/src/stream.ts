/**
 * 90/10 Shared-Scene + Targeted Private-Cue Stream Protocol Constants (D8, D9)
 * and Pure Diegetic Prose Zero-Number-Leak Guards (EVAL-04).
 */

export const PUBLIC_STREAM_MARKER = '---PUBLIC---' as const;
export const PRIVATE_STREAM_MARKER_PREFIX = '---PRIVATE:' as const;
export const PRIVATE_STREAM_MARKER_SUFFIX = '---' as const;
export const END_STREAM_MARKER = '---END---' as const;

/**
 * Lookahead buffer size (in characters) used by the WebSocket stream demuxer
 * so partial delimiter markers spanning token chunk boundaries never leak into
 * public prose output.
 */
export const STREAM_LOOKAHEAD_CHARS = 24 as const;

/** Matches `---PRIVATE:<uuid-or-id>---` markers inside a narrator stream. */
export const PRIVATE_MARKER_REGEX = /---PRIVATE:([a-zA-Z0-9_-]+)---/;

export function formatPrivateMarker(playerId: string): string {
  return `${PRIVATE_STREAM_MARKER_PREFIX}${playerId}${PRIVATE_STREAM_MARKER_SUFFIX}`;
}

/**
 * Forbidden mechanical / numeric / raw-schema patterns that MUST NEVER appear
 * in Pure Diegetic Prose delivered to WebSocket clients or stored in
 * `player_chronicle_entries` (Spec D8 & EVAL-04).
 */
export const FORBIDDEN_PROSE_PATTERNS: readonly RegExp[] = [
  /\b(?:HP|MP|XP|AC|SP)\b/,
  /\bDC\s*\d+\b/i,
  /\b\d*d(?:4|6|8|10|12|20|100)\b/i,
  /\bRoll\s*:/i,
  /\bPosition\s*:/i,
  /\bEffect\s*:/i,
  /\b(?:core_density|body_integrity|channel_tolerance|mana_reserve|ambient_mana_density|toxicity_load|stamina_reserve|currency_copper)\b/i,
  /\b\d+\s*\/\s*\d+\b/,
  /[+-]\s*\d+\s*(?:HP|MP|XP|damage|dmg|trust|fear|respect)\b/i,
  /\b(?:MODIFY_BODY_INTEGRITY|MODIFY_MANA_RESERVE|MODIFY_STAMINA|MODIFY_TOXICITY|APPLY_STATUS|REMOVE_STATUS|CONSUME_ITEM|TRANSFER_STANDARD_ITEM|DAMAGE_PROP|SET_PROP_TAG|SET_ROOM_AMBIENT_FLAG|SPAWN_EPHEMERAL_PROP|MOVE_ENTITY_LOCAL|MODIFY_NPC_RELATION|KILL_NPC|PROPOSE_PLAYER_NODE|CLAIM_MANIFESTED_UNIQUE|EMIT_WORLD_EVENT|StateDiffPatch)\b/,
  /\{\s*"[a-zA-Z0-9_]+"\s*:/,
  /---(?:PUBLIC|PRIVATE:[a-zA-Z0-9_-]+|END)---/,
] as const;

/**
 * Returns every mechanical/numeric leak snippet found in candidate prose.
 * Empty array means the prose passes the Zero-Number-Leak check (EVAL-04).
 */
export function findProseNumberLeaks(prose: string): string[] {
  const leaks: string[] = [];
  for (const pattern of FORBIDDEN_PROSE_PATTERNS) {
    const match = pattern.exec(prose);
    if (match) {
      leaks.push(match[0]);
    }
  }
  return leaks;
}

/** True iff `prose` contains zero mechanical numbers, dice terms, or raw schema leaks. */
export function isPureDiegeticProse(prose: string): boolean {
  return findProseNumberLeaks(prose).length === 0;
}
