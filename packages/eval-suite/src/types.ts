import type {
  EvalId,
  GoldenEvalCase,
  GoldenEvalResult,
  MilestoneGateStatus,
  MilestoneId,
} from '@pjow/protocol';

export interface EvalCheckRecord {
  name: string;
  passed: boolean;
  detail?: string;
}

export interface EvalExecutionContext {
  repoRoot: string;
  ddlSql: string;
  databaseUrl?: string;
}

export interface RegisteredGoldenEval {
  definition: GoldenEvalCase;
  run: (ctx: EvalExecutionContext) => Promise<GoldenEvalResult>;
}

export interface M0FoundationGateReport {
  passed: boolean;
  durationMs: number;
  checksPassed: number;
  checksTotal: number;
  failures: string[];
}

export interface EvalRunFilter {
  mode: 'all' | 'milestone' | 'eval';
  milestone?: MilestoneId;
  evalIds?: EvalId[];
}

export interface EvalSuiteReport {
  timestampIso: string;
  filter: EvalRunFilter;
  m0Gate: M0FoundationGateReport;
  totalEvals: number;
  passedEvals: number;
  failedEvals: number;
  allPassed: boolean;
  totalDurationMs: number;
  results: GoldenEvalResult[];
  milestoneGates: MilestoneGateStatus[];
}
