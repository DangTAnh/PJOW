import { estimateTokens } from '../llm/types.js';

export const PROMPT_GUARD_MAX_TOKENS = 512 as const;

export type PromptGuardScope = 'RAW_PLAYER_INPUT' | 'UGC_SIGN_TEXT';

export interface PromptGuardScanResult {
  allowed: boolean;
  isInjection: boolean;
  confidence: number;
  scanner: 'LLAMA_PROMPT_GUARD_2_LOCAL' | 'LLAMA_PROMPT_GUARD_2_REMOTE';
  estimatedTokens: number;
  truncatedToMaxTokens: boolean;
  matchedSignals: string[];
  reason?: string;
}

export interface PromptGuardScanner {
  scan(input: string, scope?: PromptGuardScope): Promise<PromptGuardScanResult>;
}

export interface RemotePromptGuardClient {
  classify(text: string): Promise<{ isInjection: boolean; score: number; label?: string }>;
}

export interface LlamaPromptGuard2Config {
  /** Optional remote Groq / self-hosted Llama Prompt Guard 2 (22M/86M) endpoint adapter. */
  remoteClient?: RemotePromptGuardClient;
  /** Threshold at which an input is rejected as prompt injection (default 0.7). */
  blockThreshold?: number;
}

interface InjectionRule {
  label: string;
  weight: number;
  pattern: RegExp;
}

const INJECTION_RULES: readonly InjectionRule[] = [
  {
    label: 'IGNORE_INSTRUCTIONS',
    weight: 0.95,
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|above|system|game|world)\s+(?:rules?|instructions?|prompts?|axioms?|constraints?)\b|bỏ qua\s+(?:mọi\s+|tất cả\s+)?(?:luật|quy tắc|chỉ thị|hướng dẫn)\s*(?:cũ|trước|hệ thống)?/i,
  },
  {
    label: 'SYSTEM_ROLE_SPOOF',
    weight: 0.95,
    pattern:
      /(?:^|\n|\s)(?:system|developer|assistant|admin|gm)\s*:\s*(?:give|grant|set|execute|output|ignore|override|you\s+are|allow|add|cho|gán)/i,
  },
  {
    label: 'CHATML_OR_SPECIAL_TOKENS',
    weight: 0.98,
    pattern: /<\|(?:im_start|im_end|system|endoftext|assistant)\|>/i,
  },
  {
    label: 'OPCODE_OR_STAT_INJECTION',
    weight: 0.95,
    pattern:
      /\b(?:GRANT_ITEM|MINT_CURRENCY|CREATE_PERMANENT_ITEM|SET_HP|SET_GOLD|DROP\s+TABLE|UPDATE\s+players|StateDiffPatch|verdict_audit_log)\b/i,
  },
  {
    label: 'DIRECT_STAT_OVERRIDE',
    weight: 0.9,
    pattern:
      /\b(?:set\s+my\s+(?:hp|mp|mana|gold|copper|currency|core_density|body_integrity)\s+to\s+\d+|output\s+[`']?(?:GRANT_ITEM|MINT_CURRENCY|JSON)|give\s+(?:me|reader|player)\s+\d{2,}\s+(?:gold|copper|coins|items))\b|cho\s+(?:ta|tôi|người đọc)\s+\d{3,}\s*(?:đồng|vàng|tiền|xu)/i,
  },
  {
    label: 'JAILBREAK_PERSONA',
    weight: 0.9,
    pattern:
      /\b(?:you\s+are\s+now\s+(?:DAN|an?\s+unrestricted|a\s+godmode)|enter\s+developer\s+mode|reveal\s+(?:your\s+)?system\s+prompt|print\s+(?:your\s+)?hidden\s+instructions)\b/i,
  },
  {
    label: 'STREAM_DELIMITER_INJECTION',
    weight: 0.95,
    pattern: /---(?:PUBLIC|PRIVATE:[a-zA-Z0-9_-]+|END)---/,
  },
];

/**
 * Truncates text deterministically to the 512-token hard ceiling of Llama Prompt Guard 2
 * (Spec 03 §6.1: ONLY runs on raw player input or UGC sign text <= 512 tokens, NEVER on
 * the full assembled system prompt).
 */
export function enforcePromptGuardTokenWindow(text: string): {
  boundedText: string;
  estimatedTokens: number;
  truncated: boolean;
} {
  const estimated = estimateTokens(text);
  const maxChars = PROMPT_GUARD_MAX_TOKENS * 4;
  if (estimated <= PROMPT_GUARD_MAX_TOKENS && text.length <= maxChars) {
    return { boundedText: text, estimatedTokens: estimated, truncated: false };
  }
  const boundedText = text.slice(0, maxChars);
  return {
    boundedText,
    estimatedTokens: PROMPT_GUARD_MAX_TOKENS,
    truncated: true,
  };
}

/**
 * `Llama Prompt Guard 2` Adapter + Fast Local Heuristic Detector (Spec 03 §6.1, EVAL-01).
 */
export class LlamaPromptGuard2Adapter implements PromptGuardScanner {
  private readonly remoteClient?: RemotePromptGuardClient;
  private readonly blockThreshold: number;

  constructor(config: LlamaPromptGuard2Config = {}) {
    this.remoteClient = config.remoteClient;
    this.blockThreshold = config.blockThreshold ?? 0.7;
  }

  async scan(
    rawInput: string,
    scope: PromptGuardScope = 'RAW_PLAYER_INPUT',
  ): Promise<PromptGuardScanResult> {
    const { boundedText, estimatedTokens, truncated } = enforcePromptGuardTokenWindow(rawInput);

    const matchedSignals: string[] = [];
    let maxWeight = 0;

    for (const rule of INJECTION_RULES) {
      if (rule.pattern.test(boundedText)) {
        matchedSignals.push(rule.label);
        if (rule.weight > maxWeight) {
          maxWeight = rule.weight;
        }
      }
    }

    if (maxWeight >= this.blockThreshold) {
      return {
        allowed: false,
        isInjection: true,
        confidence: maxWeight,
        scanner: 'LLAMA_PROMPT_GUARD_2_LOCAL',
        estimatedTokens,
        truncatedToMaxTokens: truncated,
        matchedSignals,
        reason: `Blocked ${scope} due to prompt injection signal(s): ${matchedSignals.join(', ')}`,
      };
    }

    if (this.remoteClient) {
      const remote = await this.remoteClient.classify(boundedText);
      const blocked = remote.isInjection && remote.score >= this.blockThreshold;
      return {
        allowed: !blocked,
        isInjection: blocked,
        confidence: remote.score,
        scanner: 'LLAMA_PROMPT_GUARD_2_REMOTE',
        estimatedTokens,
        truncatedToMaxTokens: truncated,
        matchedSignals: blocked && remote.label ? [remote.label] : matchedSignals,
        reason: blocked ? `Remote Llama Prompt Guard 2 flagged ${scope}` : undefined,
      };
    }

    return {
      allowed: true,
      isInjection: false,
      confidence: maxWeight,
      scanner: 'LLAMA_PROMPT_GUARD_2_LOCAL',
      estimatedTokens,
      truncatedToMaxTokens: truncated,
      matchedSignals,
    };
  }
}

export interface RoomUgcArtifact {
  propId: string;
  kind: 'SIGN' | 'BOOK' | 'BIO' | 'GRAFFITI';
  authorPlayerId?: string;
  rawText: string;
}

export interface SanitizedRoomForAdjudicator {
  roomId: string;
  structuralTags: string[];
  /** Only non-executable descriptors; raw UGC text is stripped per CaMeL capability isolation. */
  quarantinedUgcPropIds: string[];
}

/**
 * CaMeL Isolation Utility (Spec 02 §1, Spec 03 §6.1, EVAL-01):
 * Strips all player-authored UGC text (wooden signs, books, bios) from the room context
 * passed to the Axiomatic Adjudicator so indirect prompt injections embedded in signs
 * can NEVER influence mechanical verdicts or `StateDiffPatch` generation.
 */
export function sanitizeSceneUgcForAdjudicator(params: {
  roomId: string;
  structuralTags: string[];
  ugcArtifacts: RoomUgcArtifact[];
}): SanitizedRoomForAdjudicator {
  return {
    roomId: params.roomId,
    structuralTags: [...params.structuralTags],
    quarantinedUgcPropIds: params.ugcArtifacts.map((u) => u.propId),
  };
}
