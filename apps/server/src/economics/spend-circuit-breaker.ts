import type { LlmTier } from '@pjow/protocol';

export type CircuitBreakerState = 'NORMAL' | 'DEGRADED_NANO' | 'TRIPPED';

export interface SpendCircuitBreakerConfig {
  /** Hard hourly USD cap across the studio server (default $10.00/hr for Alpha). */
  hourlyCapUsd: number;
  /** Fraction of hourly cap where the server degrades to NANO/FAST tier & disables thinking (default 0.8). */
  degradeThresholdRatio?: number;
  /** Sliding window duration in ms (default 3,600,000ms = 1 hour). */
  windowMs?: number;
  now?: () => number;
}

export interface CircuitBreakerEvaluation {
  state: CircuitBreakerState;
  allowLlmCall: boolean;
  effectiveTier: LlmTier;
  allowReasoning: boolean;
  currentHourSpendUsd: number;
  hourlyCapUsd: number;
  utilizationRatio: number;
  diegeticNotice?: string;
}

interface SpendEvent {
  timestampMs: number;
  costMicroUsd: number;
}

const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * Studio Hourly Spend Circuit Breaker (Spec 03 §6.1, EVAL-10).
 *
 * - `< 80%` hourly cap: `NORMAL` (full tiering + On-Demand Reasoning permitted).
 * - `80% – <100%` hourly cap: `DEGRADED_NANO` (downgrades expensive tiers to `FAST_WORKHORSE` /
 *   `NANO_CLASSIFIER` and forces `thinking_budget = 0`).
 * - `>= 100%` hourly cap: `TRIPPED` (blocks new LLM calls cleanly with diegetic message while
 *   allowing `$0` Lane A deterministic actions to keep operating).
 */
export class StudioSpendCircuitBreaker {
  private readonly hourlyCapMicroUsd: number;
  private readonly degradeThresholdRatio: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly events: SpendEvent[] = [];

  constructor(config: SpendCircuitBreakerConfig) {
    if (config.hourlyCapUsd <= 0) {
      throw new Error('hourlyCapUsd must be > 0');
    }
    this.hourlyCapMicroUsd = Math.round(config.hourlyCapUsd * 1_000_000);
    this.degradeThresholdRatio = config.degradeThresholdRatio ?? 0.8;
    this.windowMs = config.windowMs ?? ONE_HOUR_MS;
    this.now = config.now ?? (() => Date.now());
  }

  recordSpendMicroUsd(costMicroUsd: number): void {
    if (costMicroUsd <= 0) {
      return;
    }
    this.prune();
    this.events.push({ timestampMs: this.now(), costMicroUsd });
  }

  getCurrentHourSpendMicroUsd(): number {
    this.prune();
    let total = 0;
    for (const ev of this.events) {
      total += ev.costMicroUsd;
    }
    return total;
  }

  getState(): CircuitBreakerState {
    const spent = this.getCurrentHourSpendMicroUsd();
    const ratio = spent / this.hourlyCapMicroUsd;
    if (ratio >= 1.0) {
      return 'TRIPPED';
    }
    if (ratio >= this.degradeThresholdRatio) {
      return 'DEGRADED_NANO';
    }
    return 'NORMAL';
  }

  evaluate(requestedTier: LlmTier, requestedReasoning: boolean): CircuitBreakerEvaluation {
    const spentMicro = this.getCurrentHourSpendMicroUsd();
    const currentHourSpendUsd = spentMicro / 1_000_000;
    const hourlyCapUsd = this.hourlyCapMicroUsd / 1_000_000;
    const utilizationRatio = spentMicro / this.hourlyCapMicroUsd;
    const state = this.getState();

    if (state === 'TRIPPED') {
      return {
        state,
        allowLlmCall: false,
        effectiveTier: 'NANO_CLASSIFIER',
        allowReasoning: false,
        currentHourSpendUsd,
        hourlyCapUsd,
        utilizationRatio,
        diegeticNotice:
          'A heavy ash-mist stills the chronicler’s ink for a brief spell; simple movements remain open while deeper reckonings pause.',
      };
    }

    if (state === 'DEGRADED_NANO') {
      const effectiveTier: LlmTier =
        requestedTier === 'FRONTIER_REASONER' || requestedTier === 'MID_CREATIVE'
          ? 'FAST_WORKHORSE'
          : requestedTier;
      return {
        state,
        allowLlmCall: true,
        effectiveTier,
        allowReasoning: false,
        currentHourSpendUsd,
        hourlyCapUsd,
        utilizationRatio,
      };
    }

    return {
      state,
      allowLlmCall: true,
      effectiveTier: requestedTier,
      allowReasoning: requestedReasoning,
      currentHourSpendUsd,
      hourlyCapUsd,
      utilizationRatio,
    };
  }

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    while (this.events.length > 0 && (this.events[0]?.timestampMs ?? Infinity) < cutoff) {
      this.events.shift();
    }
  }
}
