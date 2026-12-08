export interface InviteKeyRecord {
  key: string;
  maxUses: number;
  usedCount: number;
  revoked: boolean;
  expiresAtMs?: number;
  issuedToLabel?: string;
}

export interface InviteKeyValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Invite-Only Alpha Key Validator (D1, Spec 03 §6.1).
 */
export class InviteKeyValidator {
  private readonly keys = new Map<string, InviteKeyRecord>();
  private readonly now: () => number;

  constructor(initialKeys: Array<Omit<InviteKeyRecord, 'usedCount' | 'revoked'> & Partial<Pick<InviteKeyRecord, 'usedCount' | 'revoked'>>> = [], now: () => number = () => Date.now()) {
    this.now = now;
    for (const item of initialKeys) {
      this.registerKey(item);
    }
  }

  registerKey(
    record: Omit<InviteKeyRecord, 'usedCount' | 'revoked'> &
      Partial<Pick<InviteKeyRecord, 'usedCount' | 'revoked'>>,
  ): void {
    this.keys.set(record.key.trim(), {
      key: record.key.trim(),
      maxUses: record.maxUses,
      usedCount: record.usedCount ?? 0,
      revoked: record.revoked ?? false,
      expiresAtMs: record.expiresAtMs,
      issuedToLabel: record.issuedToLabel,
    });
  }

  revokeKey(key: string): void {
    const rec = this.keys.get(key.trim());
    if (rec) {
      rec.revoked = true;
    }
  }

  validateAndConsume(key: string | undefined): InviteKeyValidationResult {
    if (!key || key.trim().length === 0) {
      return { valid: false, reason: 'An Alpha seal key is required at the gate.' };
    }
    const rec = this.keys.get(key.trim());
    if (!rec) {
      return { valid: false, reason: 'That Alpha seal key is unrecognized.' };
    }
    if (rec.revoked) {
      return { valid: false, reason: 'That Alpha seal key has been revoked.' };
    }
    if (rec.expiresAtMs !== undefined && this.now() > rec.expiresAtMs) {
      return { valid: false, reason: 'That Alpha seal key has expired.' };
    }
    if (rec.usedCount >= rec.maxUses) {
      return { valid: false, reason: 'That Alpha seal key has already reached its bearer limit.' };
    }
    rec.usedCount += 1;
    return { valid: true };
  }
}

export interface TurnstileVerificationResult {
  success: boolean;
  errorCodes?: string[];
}

export interface TurnstileVerifier {
  verify(token: string | undefined, remoteIp?: string): Promise<TurnstileVerificationResult>;
}

export interface CloudflareTurnstileConfig {
  secretKey?: string;
  /** Optional custom fetch implementation for testing or proxying. */
  fetchFn?: typeof fetch;
  /** When true (e.g. local dev/tests), accepts non-empty tokens starting with `ts_ok_` without HTTP call. */
  allowDevStubTokens?: boolean;
}

/**
 * Cloudflare Turnstile Verification Hook for v1+ Public Signup & Anti-Bot Gate (Spec 03 §6.1).
 */
export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly secretKey?: string;
  private readonly fetchFn: typeof fetch;
  private readonly allowDevStubTokens: boolean;

  constructor(config: CloudflareTurnstileConfig = {}) {
    this.secretKey = config.secretKey;
    this.fetchFn = config.fetchFn ?? fetch;
    this.allowDevStubTokens = config.allowDevStubTokens ?? false;
  }

  async verify(token: string | undefined, remoteIp?: string): Promise<TurnstileVerificationResult> {
    if (!token || token.trim().length === 0) {
      return { success: false, errorCodes: ['missing-input-response'] };
    }

    if (this.allowDevStubTokens) {
      return token.startsWith('ts_ok_')
        ? { success: true }
        : { success: false, errorCodes: ['invalid-input-response'] };
    }

    if (!this.secretKey) {
      return { success: false, errorCodes: ['missing-input-secret'] };
    }

    const body = new URLSearchParams({
      secret: this.secretKey,
      response: token,
      ...(remoteIp ? { remoteip: remoteIp } : {}),
    });

    const response = await this.fetchFn(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      },
    );

    if (!response.ok) {
      return { success: false, errorCodes: [`http-${response.status}`] };
    }

    const payload = (await response.json()) as {
      success?: boolean;
      'error-codes'?: string[];
    };
    return {
      success: Boolean(payload.success),
      errorCodes: payload['error-codes'],
    };
  }
}

export interface WssRateLimiterConfig {
  /** Maximum concurrent WebSocket connections per IP (default 5). */
  maxConnectionsPerIp?: number;
  /** Maximum characters per chat frame (Spec 03 §6.1: 400 chars). */
  maxMessageChars?: number;
  /** Sliding window length for per-player message bursts (default 10_000ms). */
  messageWindowMs?: number;
  /** Max messages per player within `messageWindowMs` (default 6). */
  maxMessagesPerWindow?: number;
  /** Duplicate text suppression window (exact spam dedup absorbed at $0, default 4_000ms). */
  duplicateCooldownMs?: number;
  now?: () => number;
}

export interface WssRateDecision {
  allowed: boolean;
  isDuplicateSpam?: boolean;
  retryAfterMs?: number;
  diegeticReason?: string;
}

/**
 * WebSocket Connection & Inbound Frame Rate Guard + Exact-Spam Dedup Cache ($0).
 */
export class WssConnectionRateLimiter {
  private readonly maxConnectionsPerIp: number;
  private readonly maxMessageChars: number;
  private readonly messageWindowMs: number;
  private readonly maxMessagesPerWindow: number;
  private readonly duplicateCooldownMs: number;
  private readonly now: () => number;

  private readonly activeConnsByIp = new Map<string, number>();
  private readonly messageTimestampsByPlayer = new Map<string, number[]>();
  private readonly lastMessageByPlayer = new Map<string, { normalized: string; ts: number }>();

  constructor(config: WssRateLimiterConfig = {}) {
    this.maxConnectionsPerIp = config.maxConnectionsPerIp ?? 5;
    this.maxMessageChars = config.maxMessageChars ?? 400;
    this.messageWindowMs = config.messageWindowMs ?? 10_000;
    this.maxMessagesPerWindow = config.maxMessagesPerWindow ?? 6;
    this.duplicateCooldownMs = config.duplicateCooldownMs ?? 4_000;
    this.now = config.now ?? (() => Date.now());
  }

  acquireConnection(remoteIp: string): WssRateDecision {
    const current = this.activeConnsByIp.get(remoteIp) ?? 0;
    if (current >= this.maxConnectionsPerIp) {
      return {
        allowed: false,
        retryAfterMs: 5_000,
        diegeticReason: 'Too many silhouettes crowd this doorway from the same lantern-post.',
      };
    }
    this.activeConnsByIp.set(remoteIp, current + 1);
    return { allowed: true };
  }

  releaseConnection(remoteIp: string): void {
    const current = this.activeConnsByIp.get(remoteIp) ?? 0;
    if (current <= 1) {
      this.activeConnsByIp.delete(remoteIp);
    } else {
      this.activeConnsByIp.set(remoteIp, current - 1);
    }
  }

  checkMessage(playerId: string, rawText: string): WssRateDecision {
    if (rawText.length > this.maxMessageChars) {
      return {
        allowed: false,
        diegeticReason: 'Keep your intent brief and sharp; long speeches are lost to the rain.',
      };
    }

    const nowMs = this.now();
    const normalized = rawText.trim().toLowerCase().replace(/\s+/g, ' ');
    const previous = this.lastMessageByPlayer.get(playerId);
    if (
      previous &&
      previous.normalized === normalized &&
      nowMs - previous.ts < this.duplicateCooldownMs
    ) {
      return {
        allowed: false,
        isDuplicateSpam: true,
        retryAfterMs: this.duplicateCooldownMs - (nowMs - previous.ts),
        diegeticReason: 'Your repeated words echo unanswered against the stone walls.',
      };
    }

    const cutoff = nowMs - this.messageWindowMs;
    const timestamps = (this.messageTimestampsByPlayer.get(playerId) ?? []).filter(
      (ts) => ts >= cutoff,
    );
    if (timestamps.length >= this.maxMessagesPerWindow) {
      const oldest = timestamps[0] ?? nowMs;
      return {
        allowed: false,
        retryAfterMs: Math.max(250, oldest + this.messageWindowMs - nowMs),
        diegeticReason: 'Steadier breath—the room has not yet settled from your last move.',
      };
    }

    timestamps.push(nowMs);
    this.messageTimestampsByPlayer.set(playerId, timestamps);
    this.lastMessageByPlayer.set(playerId, { normalized, ts: nowMs });
    return { allowed: true };
  }
}
