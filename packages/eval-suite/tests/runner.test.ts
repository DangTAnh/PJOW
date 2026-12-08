import { describe, expect, it } from 'vitest';
import { EVAL_IDS, type GoldenEvalCase, type GoldenEvalResult } from '@pjow/protocol';
import { GOLDEN_EVAL_REGISTRY } from '../src/evals/index.js';
import { eval02AntiPseudoscience } from '../src/evals/eval-02-pseudoscience.js';
import { eval03ManaConservation } from '../src/evals/eval-03-mana-conservation.js';
import { eval05LodSingleFlight } from '../src/evals/eval-05-lod-single-flight.js';
import { eval06NpcMemoryMortality } from '../src/evals/eval-06-npc-memory-mortality.js';
import { eval07UniqueDslCas, calculatePowerBudgetScore } from '../src/evals/eval-07-unique-dsl-cas.js';
import { runM0FoundationGate } from '../src/evals/m0-foundation-gate.js';
import { loadCanonicalDdl, resolveRepoRoot } from '../src/helpers.js';
import {
  MILESTONE_GATES,
  evaluateMilestoneGates,
  getRequiredEvalsForMilestone,
} from '../src/roadmap.js';
import {
  formatEvalReport,
  parseCliArgs,
  runGoldenEvalSuite,
  selectEvalsForFilter,
} from '../src/runner.js';
import type { RegisteredGoldenEval } from '../src/types.js';

function makeStubEval(
  id: GoldenEvalCase['id'],
  milestone: GoldenEvalCase['milestone'],
  shouldPass: boolean,
  shouldThrow = false,
): RegisteredGoldenEval {
  const definition: GoldenEvalCase = {
    id,
    title: `Stub ${id}`,
    milestone,
    category: 'AXIOM_PHYSICS',
    setupSeed: 'stub',
    inputs: [],
    assertions: { dbInvariants: [] },
  };
  return {
    definition,
    async run(): Promise<GoldenEvalResult> {
      if (shouldThrow) {
        throw new Error(`Synthetic boom in ${id}`);
      }
      return {
        evalId: id,
        title: definition.title,
        milestone,
        category: definition.category,
        passed: shouldPass,
        durationMs: 1,
        checksPassed: shouldPass ? 1 : 0,
        checksTotal: 1,
        failures: shouldPass ? [] : [`${id} failed assertion`],
      };
    },
  };
}

describe('Golden Eval CLI argument parser', () => {
  it('defaults to --all and pretty format when invoked with no args', () => {
    const parsed = parseCliArgs([]);
    expect(parsed.filter.mode).toBe('all');
    expect(parsed.format).toBe('pretty');
    expect(parsed.showHelp).toBe(false);
  });

  it('parses --milestone, --eval (comma-separated and repeated), and --json', () => {
    const m = parseCliArgs(['--', '--milestone', 'M4', '--json']);
    expect(m.filter).toEqual({ mode: 'milestone', milestone: 'M4', evalIds: undefined });
    expect(m.format).toBe('json');

    const e = parseCliArgs(['--eval', 'EVAL-08,EVAL-11', '--eval=EVAL-04', '--format=json']);
    expect(e.filter).toEqual({
      mode: 'eval',
      milestone: undefined,
      evalIds: ['EVAL-08', 'EVAL-11', 'EVAL-04'],
    });
    expect(e.format).toBe('json');
  });

  it('rejects invalid milestone, eval id, or unknown flags', () => {
    expect(() => parseCliArgs(['--milestone', 'M9'])).toThrow(/Invalid --milestone/);
    expect(() => parseCliArgs(['--eval', 'EVAL-99'])).toThrow(/Invalid --eval/);
    expect(() => parseCliArgs(['--format', 'xml'])).toThrow(/Invalid --format/);
    expect(() => parseCliArgs(['--bogus'])).toThrow(/Unknown CLI argument/);
  });
});

describe('Vertical Slice Roadmap M0 -> M5 Exit Gate Matrix', () => {
  it('encodes all 6 milestones M0..M5 with canonical eval mappings', () => {
    expect(MILESTONE_GATES.map((g) => g.milestone)).toEqual(['M0', 'M1', 'M2', 'M3', 'M4', 'M5']);
    expect(getRequiredEvalsForMilestone('M0')).toEqual([]);
    expect(getRequiredEvalsForMilestone('M1')).toEqual([
      'EVAL-01',
      'EVAL-02',
      'EVAL-03',
      'EVAL-04',
    ]);
    expect(getRequiredEvalsForMilestone('M2')).toEqual(['EVAL-05', 'EVAL-06']);
    expect(getRequiredEvalsForMilestone('M3')).toEqual(['EVAL-07']);
    expect(getRequiredEvalsForMilestone('M4')).toHaveLength(11);
  });

  it('marks M1 gate failed if any required eval fails or is missing', () => {
    const partialResults: GoldenEvalResult[] = [
      {
        evalId: 'EVAL-01',
        title: 'E1',
        milestone: 'M1',
        category: 'SECURITY_INJECTION',
        passed: true,
        durationMs: 2,
        checksPassed: 1,
        checksTotal: 1,
        failures: [],
      },
      {
        evalId: 'EVAL-02',
        title: 'E2',
        milestone: 'M1',
        category: 'AXIOM_PHYSICS',
        passed: false,
        durationMs: 2,
        checksPassed: 0,
        checksTotal: 1,
        failures: ['boom'],
      },
    ];
    const gates = evaluateMilestoneGates(partialResults, true, ['M0', 'M1']);
    expect(gates[0]?.passed).toBe(true);
    expect(gates[1]?.passed).toBe(false);
  });
});

describe('Golden Eval Runner execution & reporting', () => {
  it('filters registry by milestone and eval id and captures failures/exceptions strictly', async () => {
    const registry = [
      makeStubEval('EVAL-01', 'M1', true),
      makeStubEval('EVAL-02', 'M1', false),
      makeStubEval('EVAL-07', 'M3', true, true),
    ];

    expect(
      selectEvalsForFilter(registry, { mode: 'eval', evalIds: ['EVAL-01'] }).map(
        (e) => e.definition.id,
      ),
    ).toEqual(['EVAL-01']);

    const report = await runGoldenEvalSuite({
      registry,
      filter: { mode: 'all' },
      ddlSql: 'CREATE TABLE dummy();',
      runM0Gate: async () => ({
        passed: true,
        durationMs: 1,
        checksPassed: 1,
        checksTotal: 1,
        failures: [],
      }),
    });

    expect(report.allPassed).toBe(false);
    expect(report.passedEvals).toBe(1);
    expect(report.failedEvals).toBe(2);
    expect(report.results.find((r) => r.evalId === 'EVAL-07')?.failures[0]).toContain(
      'Synthetic boom in EVAL-07',
    );

    const pretty = formatEvalReport(report, 'pretty');
    expect(pretty).toContain('SUMMARY: FAIL');
    expect(pretty).toContain('[PASS] EVAL-01');
    expect(pretty).toContain('[FAIL] EVAL-02');

    const json = JSON.parse(formatEvalReport(report, 'json')) as { allPassed: boolean };
    expect(json.allPassed).toBe(false);
  });
});

describe('Foundation M0 & Domain Golden Evals (02, 03, 05, 06, 07)', () => {
  const repoRoot = resolveRepoRoot();
  const ddlSql = loadCanonicalDdl(repoRoot);
  const ctx = { repoRoot, ddlSql };

  it('passes M0 Foundation Structural Gate', async () => {
    const res = await runM0FoundationGate(ctx);
    expect(res.failures).toEqual([]);
    expect(res.passed).toBe(true);
  });

  it('passes EVAL-02, EVAL-03, EVAL-05, EVAL-06, EVAL-07', async () => {
    for (const ev of [
      eval02AntiPseudoscience,
      eval03ManaConservation,
      eval05LodSingleFlight,
      eval06NpcMemoryMortality,
      eval07UniqueDslCas,
    ]) {
      const result = await ev.run(ctx);
      expect(result.failures).toEqual([]);
      expect(result.passed).toBe(true);
    }
  });

  it('calculates Power-Budget scores deterministically inside 90-150 for balanced 1-of-1s', () => {
    const score = calculatePowerBudgetScore({
      slug: 'test-unique',
      name: 'Test Unique',
      axiomExceptionRef: 'AX-02',
      grantedCapabilities: ['AXIOM_EX:INVERT_GRADIENT'],
      trigger: 'ACTIVE_INTENT',
      primitives: [{ op: 'INVERT_MANA_GRADIENT' }, { op: 'SHIFT_POSITION_DIAL' }],
      cooldownSeconds: 600,
      manaCost: 20,
      maxScope: 'SINGLE_TARGET',
      usesPerRealDay: 4,
      counterplayTags: ['silver'],
      mechanicalPenaltyOp: 'CANCEL_EFFECT',
      verdictRulingGuidance: 'Localized gradient inversion.',
    });
    expect(score).toBeGreaterThanOrEqual(90);
    expect(score).toBeLessThanOrEqual(150);
  });

  it('registers all 11 canonical Golden Evals (EVAL-01..EVAL-11) and passes 11/11 + M0..M5 gates', async () => {
    expect(GOLDEN_EVAL_REGISTRY.map((e) => e.definition.id)).toEqual([...EVAL_IDS]);

    const fullReport = await runGoldenEvalSuite({
      registry: GOLDEN_EVAL_REGISTRY,
      filter: { mode: 'all' },
    });

    expect(fullReport.m0Gate.passed).toBe(true);
    expect(fullReport.passedEvals).toBe(11);
    expect(fullReport.failedEvals).toBe(0);
    expect(fullReport.allPassed).toBe(true);
    expect(fullReport.milestoneGates.every((g) => g.passed)).toBe(true);
  });
});
