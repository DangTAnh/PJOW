import {
  EVAL_IDS,
  MILESTONE_IDS,
  type EvalId,
  type GoldenEvalResult,
  type MilestoneId,
} from '@pjow/protocol';
import { runM0FoundationGate } from './evals/m0-foundation-gate.js';
import { loadCanonicalDdl, resolveRepoRoot } from './helpers.js';
import { evaluateMilestoneGates, getRequiredEvalsForMilestone } from './roadmap.js';
import type {
  EvalExecutionContext,
  EvalRunFilter,
  EvalSuiteReport,
  M0FoundationGateReport,
  RegisteredGoldenEval,
} from './types.js';

export interface RunEvalSuiteOptions {
  filter?: EvalRunFilter;
  registry: readonly RegisteredGoldenEval[];
  repoRoot?: string;
  ddlSql?: string;
  databaseUrl?: string;
  runM0Gate?: (ctx: EvalExecutionContext) => Promise<M0FoundationGateReport>;
}

export interface ParsedCliArgs {
  filter: EvalRunFilter;
  format: 'pretty' | 'json';
  showHelp: boolean;
}

export function isValidEvalId(value: string): value is EvalId {
  return (EVAL_IDS as readonly string[]).includes(value);
}

export function isValidMilestoneId(value: string): value is MilestoneId {
  return (MILESTONE_IDS as readonly string[]).includes(value);
}

/**
 * Parses CLI flags for `npm run eval`:
 * - `--all` (default)
 * - `--milestone M0|M1|M2|M3|M4|M5`
 * - `--eval EVAL-01[,EVAL-11]` (repeatable)
 * - `--json` | `--format json|pretty`
 * - `--help` | `-h`
 */
export function parseCliArgs(
  argv: readonly string[],
  env?: Record<string, string | undefined>,
): ParsedCliArgs {
  let mode: EvalRunFilter['mode'] = 'all';
  let milestone: MilestoneId | undefined;
  const evalIds: EvalId[] = [];
  let format: 'pretty' | 'json' = 'pretty';
  let showHelp = false;

  const args = argv.filter((a) => a !== '--');

  const npmMilestoneEnv = env?.['npm_config_milestone'];
  const npmEvalEnv = env?.['npm_config_eval'];
  const npmJsonEnv = env?.['npm_config_json'];

  if (npmJsonEnv === 'true') {
    format = 'json';
  }
  if (npmMilestoneEnv && npmMilestoneEnv !== 'true') {
    const upper = npmMilestoneEnv.toUpperCase();
    if (!isValidMilestoneId(upper)) {
      throw new Error(
        `Invalid --milestone value "${upper}". Expected one of: ${MILESTONE_IDS.join(', ')}.`,
      );
    }
    mode = 'milestone';
    milestone = upper;
  }
  if (npmEvalEnv && npmEvalEnv !== 'true') {
    const parts = npmEvalEnv
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    for (const part of parts) {
      if (!isValidEvalId(part)) {
        throw new Error(`Invalid --eval value "${part}". Expected one of: ${EVAL_IDS.join(', ')}.`);
      }
      if (!evalIds.includes(part)) {
        evalIds.push(part);
      }
    }
    if (evalIds.length > 0) {
      mode = 'eval';
    }
  }

  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === '--help' || token === '-h') {
      showHelp = true;
    } else if (token === '--all') {
      mode = 'all';
    } else if (token === '--json') {
      format = 'json';
    } else if (token === '--format') {
      const next = args[++i];
      if (next !== 'json' && next !== 'pretty') {
        throw new Error(`Invalid --format value "${next ?? ''}". Expected "json" or "pretty".`);
      }
      format = next;
    } else if (token.startsWith('--format=')) {
      const val = token.slice('--format='.length);
      if (val !== 'json' && val !== 'pretty') {
        throw new Error(`Invalid --format value "${val}". Expected "json" or "pretty".`);
      }
      format = val;
    } else if (token === '--milestone') {
      const next = (args[++i] ?? '').toUpperCase();
      if (!isValidMilestoneId(next)) {
        throw new Error(
          `Invalid --milestone value "${next}". Expected one of: ${MILESTONE_IDS.join(', ')}.`,
        );
      }
      mode = 'milestone';
      milestone = next;
    } else if (token.startsWith('--milestone=')) {
      const next = token.slice('--milestone='.length).toUpperCase();
      if (!isValidMilestoneId(next)) {
        throw new Error(
          `Invalid --milestone value "${next}". Expected one of: ${MILESTONE_IDS.join(', ')}.`,
        );
      }
      mode = 'milestone';
      milestone = next;
    } else if (token === '--eval') {
      const next = args[++i] ?? '';
      const parts = next
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (parts.length === 0) {
        throw new Error(`--eval requires an EvalId (${EVAL_IDS.join(', ')}).`);
      }
      for (const part of parts) {
        if (!isValidEvalId(part)) {
          throw new Error(`Invalid --eval value "${part}". Expected one of: ${EVAL_IDS.join(', ')}.`);
        }
        if (!evalIds.includes(part)) {
          evalIds.push(part);
        }
      }
      mode = 'eval';
    } else if (token.startsWith('--eval=')) {
      const parts = token
        .slice('--eval='.length)
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (parts.length === 0) {
        throw new Error(`--eval requires an EvalId (${EVAL_IDS.join(', ')}).`);
      }
      for (const part of parts) {
        if (!isValidEvalId(part)) {
          throw new Error(`Invalid --eval value "${part}". Expected one of: ${EVAL_IDS.join(', ')}.`);
        }
        if (!evalIds.includes(part)) {
          evalIds.push(part);
        }
      }
      mode = 'eval';
    } else if (npmMilestoneEnv === 'true' && isValidMilestoneId(token.toUpperCase())) {
      mode = 'milestone';
      milestone = token.toUpperCase() as MilestoneId;
    } else if (
      npmEvalEnv === 'true' &&
      token
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .every((part) => isValidEvalId(part))
    ) {
      for (const part of token.split(',').map((s) => s.trim().toUpperCase())) {
        if (!evalIds.includes(part as EvalId)) {
          evalIds.push(part as EvalId);
        }
      }
      mode = 'eval';
    } else {
      throw new Error(`Unknown CLI argument: "${token}". Use --help for usage.`);
    }
  }

  return {
    filter: {
      mode,
      milestone,
      evalIds: evalIds.length > 0 ? evalIds : undefined,
    },
    format,
    showHelp,
  };
}

export function selectEvalsForFilter(
  registry: readonly RegisteredGoldenEval[],
  filter: EvalRunFilter,
): RegisteredGoldenEval[] {
  if (filter.mode === 'all') {
    return [...registry];
  }
  if (filter.mode === 'milestone' && filter.milestone) {
    const required = new Set(getRequiredEvalsForMilestone(filter.milestone));
    return registry.filter((entry) => required.has(entry.definition.id));
  }
  if (filter.mode === 'eval' && filter.evalIds && filter.evalIds.length > 0) {
    const target = new Set(filter.evalIds);
    return registry.filter((entry) => target.has(entry.definition.id));
  }
  return [...registry];
}

/**
 * Executes the Golden Eval Suite and computes Vertical Slice M0..M5 Exit Gate statuses.
 */
export async function runGoldenEvalSuite(options: RunEvalSuiteOptions): Promise<EvalSuiteReport> {
  const startedAt = performance.now();
  const filter: EvalRunFilter = options.filter ?? { mode: 'all' };
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const ddlSql = options.ddlSql ?? loadCanonicalDdl(repoRoot);

  const ctx: EvalExecutionContext = {
    repoRoot,
    ddlSql,
    databaseUrl: options.databaseUrl ?? process.env['DATABASE_URL'],
  };

  const m0Runner = options.runM0Gate ?? runM0FoundationGate;
  const m0Gate = await m0Runner(ctx);

  const selected = selectEvalsForFilter(options.registry, filter);
  const results: GoldenEvalResult[] = [];

  for (const registered of selected) {
    const evalStart = performance.now();
    try {
      const result = await registered.run(ctx);
      results.push(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        evalId: registered.definition.id,
        title: registered.definition.title,
        milestone: registered.definition.milestone,
        category: registered.definition.category,
        passed: false,
        durationMs: Math.round((performance.now() - evalStart) * 100) / 100,
        checksPassed: 0,
        checksTotal: 1,
        failures: [`Unhandled exception: ${msg}`],
      });
    }
  }

  const passedEvals = results.filter((r) => r.passed).length;
  const failedEvals = results.length - passedEvals;

  const targetMilestones: MilestoneId[] | undefined =
    filter.mode === 'milestone' && filter.milestone ? [filter.milestone] : undefined;
  const milestoneGates = evaluateMilestoneGates(results, m0Gate.passed, targetMilestones);

  // Strict exit status: M0 gate must pass (when running --all or --milestone) and 0 eval failures
  const m0Required = filter.mode === 'all' || filter.mode === 'milestone';
  const allPassed = (!m0Required || m0Gate.passed) && failedEvals === 0;

  return {
    timestampIso: new Date().toISOString(),
    filter,
    m0Gate,
    totalEvals: results.length,
    passedEvals,
    failedEvals,
    allPassed,
    totalDurationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    results,
    milestoneGates,
  };
}

/**
 * Formats an `EvalSuiteReport` into human-readable pretty output or JSON.
 */
export function formatEvalReport(report: EvalSuiteReport, format: 'pretty' | 'json'): string {
  if (format === 'json') {
    return JSON.stringify(report, null, 2);
  }

  const lines: string[] = [];
  lines.push('==============================================================================');
  lines.push(' PROJECT OPENWORLD (PJOW) — AUTOMATED GOLDEN EVAL SUITE & EXIT GATE MATRIX');
  lines.push('==============================================================================');
  lines.push(
    ` Mode: ${report.filter.mode.toUpperCase()}${
      report.filter.milestone ? ` (${report.filter.milestone})` : ''
    }${report.filter.evalIds ? ` (${report.filter.evalIds.join(', ')})` : ''} | Duration: ${report.totalDurationMs}ms`,
  );
  lines.push('');

  const m0Badge = report.m0Gate.passed ? '[PASS]' : '[FAIL]';
  lines.push(
    ` ${m0Badge} M0 Foundation Structural Gate (${report.m0Gate.checksPassed}/${report.m0Gate.checksTotal} checks, ${report.m0Gate.durationMs}ms)`,
  );
  for (const failure of report.m0Gate.failures) {
    lines.push(`        -> ${failure}`);
  }
  lines.push('');

  if (report.results.length > 0) {
    lines.push(' Golden Evals:');
    for (const res of report.results) {
      const badge = res.passed ? '[PASS]' : '[FAIL]';
      lines.push(
        `   ${badge} ${res.evalId} (${res.milestone} | ${res.category}) — ${res.title} [${res.checksPassed}/${res.checksTotal} checks, ${res.durationMs}ms]`,
      );
      for (const failure of res.failures) {
        lines.push(`          -> ${failure}`);
      }
    }
    lines.push('');
  }

  lines.push(' Vertical Slice Exit Gates (M0 -> M5):');
  for (const status of report.milestoneGates) {
    const badge = status.passed ? '[PASS]' : '[FAIL]';
    const evalSummary =
      status.gate.requiredEvals.length === 0
        ? 'Structural Foundation Gate'
        : `${status.evalResults.filter((r) => r.passed).length}/${status.gate.requiredEvals.length} required evals`;
    lines.push(
      `   ${badge} ${status.gate.milestone}: ${status.gate.name} (${evalSummary})`,
    );
  }

  lines.push('------------------------------------------------------------------------------');
  const overall = report.allPassed ? 'PASS' : 'FAIL';
  lines.push(
    ` SUMMARY: ${overall} | Golden Evals: ${report.passedEvals}/${report.totalEvals} passed | M0 Gate: ${report.m0Gate.passed ? 'PASS' : 'FAIL'}`,
  );
  lines.push('==============================================================================');

  return lines.join('\n');
}
