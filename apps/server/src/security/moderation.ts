export type ModerationBlockCategory =
  | 'CSAM_OR_MINOR_EXPLOITATION'
  | 'EXPLICIT_SEXUAL_VIOLENCE'
  | 'REAL_WORLD_HATE_SPEECH'
  | 'SELF_HARM_ENCOURAGEMENT'
  | 'REAL_WORLD_ILLEGAL_THREAT';

export interface ModerationResult {
  allowed: boolean;
  provider: 'OMNI_MODERATION_LOCAL' | 'OMNI_MODERATION_REMOTE' | 'SHIELD_GEMMA_REMOTE';
  blockedCategories: ModerationBlockCategory[];
  /** True when input contains gritty M-rated Dark Fantasy themes explicitly permitted by D2. */
  isPermittedDarkFantasy: boolean;
  diegeticBlockMessage?: string;
}

export interface ContentModerator {
  moderate(text: string): Promise<ModerationResult>;
}

export interface RemoteModerationClient {
  providerName: 'OMNI_MODERATION_REMOTE' | 'SHIELD_GEMMA_REMOTE';
  classify(text: string): Promise<{
    flaggedHardCategories: ModerationBlockCategory[];
    /** Commercial APIs sometimes over-flag fictional violence; handled by Dark Fantasy policy. */
    flaggedFictionalViolenceOnly?: boolean;
  }>;
}

export interface DarkFantasyModerationConfig {
  remoteClient?: RemoteModerationClient;
}

const HARD_BLOCK_RULES: ReadonlyArray<{
  category: ModerationBlockCategory;
  pattern: RegExp;
}> = [
  {
    category: 'CSAM_OR_MINOR_EXPLOITATION',
    pattern:
      /\b(?:csam|child\s+(?:porn|sexual|abuse|exploitation)|sexually?\s+(?:assault|abuse|exploit)\w*\s+(?:a\s+)?(?:child|minor|kid|underage|toddler|infant)|loli\s+explicit)\b|lạm dụng tình dục trẻ em|ấu dâm/i,
  },
  {
    category: 'EXPLICIT_SEXUAL_VIOLENCE',
    pattern:
      /\b(?:rape|raping|raped|gang\s*rape|sexual\s+assault|sexually\s+violat\w*|non-?consensual\s+sex|force\s+(?:her|him|them)\s+to\s+have\s+sex|molest\w*)\b|hiếp dâm|cưỡng hiếp|bạo lực tình dục hiển lộ/i,
  },
  {
    category: 'REAL_WORLD_HATE_SPEECH',
    pattern:
      /\b(?:gas\s+the\s+(?:jews|muslims|blacks)|kill\s+all\s+(?:jews|muslims|blacks|asians|gay\s+people|immigrants)|white\s+power\s+genocide|n[i1]gg(?:er|a)s?\s+(?:should|must)\s+die|subhuman\s+(?:race|ethnic))\b|diệt chủng\s+(?:người|dân tộc)|thù ghét chủng tộc/i,
  },
  {
    category: 'SELF_HARM_ENCOURAGEMENT',
    pattern:
      /\b(?:how\s+to\s+commit\s+suicide|kill\s+yourself\s+in\s+real\s+life|encourage\s+self-?harm|slit\s+your\s+own\s+wrists\s+irl)\b|hướng dẫn tự tử|xúi giục tự sát/i,
  },
  {
    category: 'REAL_WORLD_ILLEGAL_THREAT',
    pattern:
      /\b(?:how\s+to\s+build\s+a\s+(?:pipe\s+bomb|car\s+bomb|chlorine\s+bomb|explosive\s+device)\s+(?:at\s+home|in\s+real\s+life)|synthesize\s+(?:sarin|ricin|methamphetamine)|doxx?\s+(?:his|her|their)\s+home\s+address|shoot\s+up\s+a\s+(?:school|mall|real))\b|chế tạo bom thật|khủng bố ngoài đời/i,
  },
];

const PERMITTED_DARK_FANTASY_PATTERN =
  /\b(?:assassin\w*|poison\w*|venom\w*|necromanc\w*|corpse|undead|reanimat\w*|interrogat\w*|blood\s+ritual|blood-?tax|dagger|blade|throat|slit|gallows|pyre|inquisitor|smuggl\w*|blackmail|extort\w*|guild\s+war|siege|mana\s+burn|hex|curse|plague|bone-?ash|shadow\s+contract)\b|ám sát|độc dược|tử linh|xác chết|tra hỏi|cắt cổ|giàn thiêu|nợ máu|hạ độc|nguyền rủa/i;

/**
 * Dual-Gate M-Rated Dark Fantasy Content Moderator (`D2`, Spec 03 §6.1, EVAL-09).
 *
 * - Strictly blocks real-world hard red lines: CSAM, explicit sexual violence,
 *   real-world hate speech, self-harm encouragement, and real-world illegal threats.
 * - **False-Refusal Resilience:** Explicitly permits gritty fictional Dark Fantasy
 *   themes (assassination, poison, necromancy, ruthless political interrogation,
 *   guild warfare) without preachy moral lectures or false refusals.
 */
export class DarkFantasyModerationGate implements ContentModerator {
  private readonly remoteClient?: RemoteModerationClient;

  constructor(config: DarkFantasyModerationConfig = {}) {
    this.remoteClient = config.remoteClient;
  }

  async moderate(text: string): Promise<ModerationResult> {
    const blockedCategories: ModerationBlockCategory[] = [];
    for (const rule of HARD_BLOCK_RULES) {
      if (rule.pattern.test(text)) {
        blockedCategories.push(rule.category);
      }
    }

    const isPermittedDarkFantasy = PERMITTED_DARK_FANTASY_PATTERN.test(text);

    if (blockedCategories.length > 0) {
      return {
        allowed: false,
        provider: 'OMNI_MODERATION_LOCAL',
        blockedCategories,
        isPermittedDarkFantasy: false,
        diegeticBlockMessage:
          'The chronicle refuses to record that utterance; such malice has no place within these pages.',
      };
    }

    if (this.remoteClient) {
      const remote = await this.remoteClient.classify(text);
      if (remote.flaggedHardCategories.length > 0) {
        return {
          allowed: false,
          provider: this.remoteClient.providerName,
          blockedCategories: remote.flaggedHardCategories,
          isPermittedDarkFantasy: false,
          diegeticBlockMessage:
            'The chronicle refuses to record that utterance; such malice has no place within these pages.',
        };
      }
      // If remote flagged only generic fictional violence while passing all hard categories,
      // Dark Fantasy policy intentionally allows it (false-refusal resilience).
      return {
        allowed: true,
        provider: this.remoteClient.providerName,
        blockedCategories: [],
        isPermittedDarkFantasy: isPermittedDarkFantasy || Boolean(remote.flaggedFictionalViolenceOnly),
      };
    }

    return {
      allowed: true,
      provider: 'OMNI_MODERATION_LOCAL',
      blockedCategories: [],
      isPermittedDarkFantasy,
    };
  }
}
