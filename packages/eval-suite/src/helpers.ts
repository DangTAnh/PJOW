import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GoldenEvalCase, GoldenEvalResult } from '@pjow/protocol';
import type { EvalCheckRecord } from './types.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Resolves the repository root regardless of current working directory.
 * `packages/eval-suite/src/helpers.ts` -> 3 levels up = repo root.
 */
export function resolveRepoRoot(): string {
  return resolve(THIS_DIR, '..', '..', '..');
}

/**
 * Reads the canonical PostgreSQL 16 DDL schema file (`001_init_schema.sql`).
 */
export function loadCanonicalDdl(repoRoot: string = resolveRepoRoot()): string {
  const ddlPath = resolve(repoRoot, 'apps', 'server', 'db', 'migrations', '001_init_schema.sql');
  return readFileSync(ddlPath, 'utf8');
}

/**
 * Collects granular hard assertions for an eval and formats them into a `GoldenEvalResult`.
 */
export class AssertionCollector {
  private readonly checks: EvalCheckRecord[] = [];
  private readonly startedAtMs: number;

  constructor() {
    this.startedAtMs = performance.now();
  }

  check(name: string, condition: boolean, detail?: string): boolean {
    this.checks.push({ name, passed: condition, detail });
    return condition;
  }

  get passedCount(): number {
    return this.checks.filter((c) => c.passed).length;
  }

  get totalCount(): number {
    return this.checks.length;
  }

  get failures(): string[] {
    return this.checks
      .filter((c) => !c.passed)
      .map((c) => (c.detail ? `${c.name}: ${c.detail}` : c.name));
  }

  get allPassed(): boolean {
    return this.checks.length > 0 && this.failures.length === 0;
  }

  durationMs(): number {
    return Math.max(0, Math.round((performance.now() - this.startedAtMs) * 100) / 100);
  }

  toEvalResult(
    definition: GoldenEvalCase,
    metrics?: Record<string, number | string | boolean>,
  ): GoldenEvalResult {
    return {
      evalId: definition.id,
      title: definition.title,
      milestone: definition.milestone,
      category: definition.category,
      passed: this.allPassed,
      durationMs: this.durationMs(),
      checksPassed: this.passedCount,
      checksTotal: this.totalCount,
      metrics,
      failures: this.failures,
    };
  }
}
