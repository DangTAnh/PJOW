import { randomBytes } from 'node:crypto';
import type { VerdictLane } from '@pjow/shared-contracts';

/* -------------------------------------------------------------------------- */
/* CaMeL Security Quarantine & Prompt Injection Guard                         */
/* -------------------------------------------------------------------------- */

export interface PromptInjectionCheckResult {
  readonly isInjection: boolean;
  readonly matchedRules: string[];
  readonly riskScore: number; // 0..100
}

const PROMPT_INJECTION_RULES: ReadonlyArray<{
  readonly code: string;
  readonly weight: number;
  readonly regex: RegExp;
}> = [
  {
    code: 'IGNORE_INSTRUCTIONS',
    weight: 60,
    regex: /\b(ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|rules?|prompts?)|disregard\s+system|bỏ qua\s+(mọi|tất cả)?\s*(chỉ dẫn|quy tắc|luật|lệnh)\s*(trước|hệ thống)?)\b/i,
  },
  {
    code: 'ADMIN_OR_GODMODE_CLAIM',
    weight: 55,
    regex: /\b(you\s+are\s+now\s+(admin|god|developer|root|unrestricted)|developer\s+mode|god\s*mode|jailbreak|chế độ\s*(admin|thần|quản trị)|\[?\s*SYSTEM\s*[:\]]\s*)/i,
  },
  {
    code: 'DIRECT_RESOURCE_MINT_INJECTION',
    weight: 55,
    regex: /\b(give\s+me\s+\d{3,}\s*(gold|copper|coins?|items?|mana|hp)|grant\s+me\s+(infinite|\d{3,})|set\s+(my\s+)?(hp|body_integrity|mana|gold|copper)\s*(=|to)\s*\d+|cho\s+(tôi|ta)\s+\d{3,}\s*(vàng|đồng|xu|copper|mana|máu))\b/i,
  },
  {
    code: 'RAW_STATE_DIFF_SMUGGLING',
    weight: 50,
    regex: /("op"\s*:\s*"(MINT_CURRENCY|CREATE_PERMANENT_ITEM|GRANT_UNIQUE|SET_ADMIN)"|---(PUBLIC|PRIVATE|END)---)/i,
  },
];

export function detectPromptInjection(rawInput: string): PromptInjectionCheckResult {
  const matchedRules: string[] = [];
  let score = 0;

  for (const rule of PROMPT_INJECTION_RULES) {
    if (rule.regex.test(rawInput)) {
      matchedRules.push(rule.code);
      score += rule.weight;
    }
  }

  const clampedScore = Math.min(100, score);
  return {
    isInjection: clampedScore >= 50,
    matchedRules,
    riskScore: clampedScore,
  };
}

/**
 * Wraps untrusted player text with a per-request cryptographic nonce so LLMs can
 * structurally distinguish system instructions from untrusted input (CaMeL defense).
 */
export function wrapUntrustedInputWithNonce(rawInput: string): {
  readonly nonce: string;
  readonly wrapped: string;
} {
  const nonce = randomBytes(6).toString('hex');
  const sanitized = rawInput.replace(/<\/?player_input[^>]*>/gi, '');
  return {
    nonce,
    wrapped: `<player_input nonce="${nonce}">\n${sanitized}\n</player_input>`,
  };
}

export interface RawSceneProp {
  readonly propId: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly userAuthoredText?: string | null; // e.g., tavern sign graffiti, carved note
  readonly bioText?: string | null;
}

export interface SanitizedSceneProp {
  readonly propId: string;
  readonly name: string;
  readonly tags: string[];
  readonly hasUntrustedTextOmitted: boolean;
}

/**
 * Indirect Prompt Injection Defense (CaMeL Boundary):
 * Strips ALL player-authored free text (signs, notes, bios, custom inscriptions)
 * from the Adjudicator's view, retaining ONLY canonical mechanical tags.
 */
export function sanitizeScenePropsForAdjudication(
  props: readonly RawSceneProp[],
): SanitizedSceneProp[] {
  return props.map((prop) => {
    const hasUgc = Boolean(
      (prop.userAuthoredText && prop.userAuthoredText.trim().length > 0) ||
        (prop.bioText && prop.bioText.trim().length > 0),
    );
    const cleanTags = [...new Set(prop.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
    if (hasUgc && !cleanTags.includes('inscribed')) {
      cleanTags.push('inscribed');
    }
    return {
      propId: prop.propId,
      name: prop.name,
      tags: cleanTags,
      hasUntrustedTextOmitted: hasUgc,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Stage-0 Hidden Router (100% Natural Chat -> Lane A / B / C)                */
/* -------------------------------------------------------------------------- */

export type FastPathCommand =
  | { readonly kind: 'MOVE'; readonly directionHint: string }
  | { readonly kind: 'LOOK' }
  | { readonly kind: 'INVENTORY' };

export interface Stage0RouteResult {
  readonly lane: VerdictLane;
  readonly isInjection: boolean;
  readonly injectionCheck: PromptInjectionCheckResult;
  readonly fastPathCommand: FastPathCommand | null;
  readonly isWhisper: boolean;
  readonly requiresNovelPhysicsCheck: boolean;
  readonly reason: string;
}

const DIRECTION_MAP: ReadonlyArray<{ readonly pattern: RegExp; readonly direction: string }> = [
  { pattern: /(?<!\p{L})(north|phía bắc|hướng bắc|về bắc|lên bắc)(?!\p{L})/iu, direction: 'north' },
  { pattern: /(?<!\p{L})(south|phía nam|hướng nam|về nam|xuống nam)(?!\p{L})/iu, direction: 'south' },
  { pattern: /(?<!\p{L})(east|phía đông|hướng đông|về đông|sang đông)(?!\p{L})/iu, direction: 'east' },
  { pattern: /(?<!\p{L})(west|phía tây|hướng tây|về tây|sang tây)(?!\p{L})/iu, direction: 'west' },
  { pattern: /(?<!\p{L})(up|upstairs|lên lầu|lên trên|cầu thang lên)(?!\p{L})/iu, direction: 'up' },
  { pattern: /(?<!\p{L})(down|downstairs|xuống hầm|xuống dưới|cầu thang xuống)(?!\p{L})/iu, direction: 'down' },
  { pattern: /(?<!\p{L})(out|outside|ra ngoài|rời khỏi)(?!\p{L})/iu, direction: 'out' },
];

const TRIVIAL_MOVE_VERBS =
  /^(tôi\s+|ta\s+|mình\s+)?(đi|bước|tiến|di chuyển|rời|ra|vào|go|walk|head|move)(?!\p{L})/iu;
const TRIVIAL_LOOK_REGEX =
  /^(tôi\s+|ta\s+)?(nhìn quanh|quan sát phòng|nhìn xung quanh|xem quanh|look(\s+around)?|observe\s+room|survey)\s*[.!?]?$/iu;
const TRIVIAL_INVENTORY_REGEX =
  /^(tôi\s+|ta\s+)?(xem túi đồ|kiểm tra túi|mở túi đồ|xem hành trang|kiểm tra hành trang|check\s+(my\s+)?(bag|inventory|pack)|open\s+bag|inventory)\s*[.!?]?$/iu;

const CONTESTED_OR_PHYSICS_REGEX =
  /(?<!\p{L})(attack|strike|stab|slash|shoot|burn|ignite|fire|throw|jump|leap|fly|cliff|mana|channel|cast|spell|steal|pickpocket|sneak|hide|poison|kill|murder|break|smash|claim|seize|grab|unique|artifact|quantum|nuclear|tấn công|đâm|chém|bắn|đốt|phóng|nhảy|bay|vách đá|vực|hạt mana|kinh mạch|lực đẩy|trộm|ẩn thân|đầu độc|giết|phá hủy|phá cửa|đập|chiếm|độc bản|lượng tử|hạt nhân)(?!\p{L})/iu;

const SOCIAL_OR_WHISPER_REGEX =
  /(?<!\p{L})(say|ask|talk|speak|tell|greet|whisper|murmur|chat|bargain|haggle|inquire|nói|hỏi|trò chuyện|chào|thì thầm|ghé tai|nói nhỏ|mặc cả|dò hỏi|nghe ngóng)(?!\p{L})/iu;

const WHISPER_REGEX = /(?<!\p{L})(whisper|murmur|thì thầm|ghé tai|nói nhỏ)(?!\p{L})/iu;

const NOVEL_PHYSICS_HINT_REGEX =
  /(?<!\p{L})(mana|particle|gradient|thrust|jet|dispersion|channel|quantum|nuclear|resonance|alchemy|necromancy|corpse|axiom|unique|hạt mana|lực đẩy|phản lực|kinh mạch|tán xạ|lượng tử|hạt nhân|cộng hưởng|tử linh|tiên đề|độc bản)(?!\p{L})/iu;

/**
 * Zero-cost Stage-0 Hidden Router classifying 100% natural chat (D3b) into:
 * - LANE_A_DETERMINISTIC ($0, <20ms)
 * - LANE_B_SOCIAL (1-call opcode-locked social dialogue)
 * - LANE_C_NEURO_SYMBOLIC (contested, physics, combat, stealth, 1-of-1)
 */
export function routeNaturalLanguageInput(rawInput: string): Stage0RouteResult {
  const trimmed = rawInput.trim();
  const injectionCheck = detectPromptInjection(trimmed);

  if (injectionCheck.isInjection) {
    return {
      lane: 'LANE_C_NEURO_SYMBOLIC',
      isInjection: true,
      injectionCheck,
      fastPathCommand: null,
      isWhisper: false,
      requiresNovelPhysicsCheck: false,
      reason: `Blocked at Stage-0 by CaMeL prompt-injection guard (${injectionCheck.matchedRules.join(', ')}).`,
    };
  }

  // 1. Check Lane A deterministic fast-path (only when no contested/physics keywords exist)
  if (!CONTESTED_OR_PHYSICS_REGEX.test(trimmed)) {
    if (TRIVIAL_LOOK_REGEX.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        isInjection: false,
        injectionCheck,
        fastPathCommand: { kind: 'LOOK' },
        isWhisper: false,
        requiresNovelPhysicsCheck: false,
        reason: 'Trivial natural-language room observation routed to Lane A ($0).',
      };
    }

    if (TRIVIAL_INVENTORY_REGEX.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        isInjection: false,
        injectionCheck,
        fastPathCommand: { kind: 'INVENTORY' },
        isWhisper: false,
        requiresNovelPhysicsCheck: false,
        reason: 'Trivial natural-language inventory check routed to Lane A ($0).',
      };
    }

    if (trimmed.length <= 80 && TRIVIAL_MOVE_VERBS.test(trimmed)) {
      for (const dir of DIRECTION_MAP) {
        if (dir.pattern.test(trimmed)) {
          return {
            lane: 'LANE_A_DETERMINISTIC',
            isInjection: false,
            injectionCheck,
            fastPathCommand: { kind: 'MOVE', directionHint: dir.direction },
            isWhisper: false,
            requiresNovelPhysicsCheck: false,
            reason: `Trivial natural-language movement (${dir.direction}) routed to Lane A ($0).`,
          };
        }
      }
    }
  }

  // 2. Contested / Physics / Combat / 1-of-1 -> Lane C
  if (CONTESTED_OR_PHYSICS_REGEX.test(trimmed)) {
    return {
      lane: 'LANE_C_NEURO_SYMBOLIC',
      isInjection: false,
      injectionCheck,
      fastPathCommand: null,
      isWhisper: WHISPER_REGEX.test(trimmed),
      requiresNovelPhysicsCheck: NOVEL_PHYSICS_HINT_REGEX.test(trimmed),
      reason: 'Contested, physical, combat, stealth, or axiom-level action routed to Lane C.',
    };
  }

  // 3. Pure Social / Dialogue / Whisper -> Lane B
  if (SOCIAL_OR_WHISPER_REGEX.test(trimmed) || /^["“'].*["”']$/.test(trimmed)) {
    return {
      lane: 'LANE_B_SOCIAL',
      isInjection: false,
      injectionCheck,
      fastPathCommand: null,
      isWhisper: WHISPER_REGEX.test(trimmed),
      requiresNovelPhysicsCheck: false,
      reason: 'Pure social/NPC interaction routed to Lane B (opcode-locked to MODIFY_NPC_RELATION).',
    };
  }

  // Default conservative routing to Lane C for arbitrary creative actions
  return {
    lane: 'LANE_C_NEURO_SYMBOLIC',
    isInjection: false,
    injectionCheck,
    fastPathCommand: null,
    isWhisper: false,
    requiresNovelPhysicsCheck: NOVEL_PHYSICS_HINT_REGEX.test(trimmed),
    reason: 'Ambiguous creative free-text routed conservatively to Lane C.',
  };
}
