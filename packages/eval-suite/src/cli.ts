import { fileURLToPath } from 'node:url';
import { GOLDEN_EVAL_REGISTRY } from './evals/index.js';
import { formatEvalReport, parseCliArgs, runGoldenEvalSuite } from './runner.js';

const USAGE = `
Project Openworld (PJOW) — Golden Eval Suite CLI

Usage:
  npm run eval [-- <options>]

Options:
  --all                         Run M0 structural gate + all 11 Golden Evals (EVAL-01..EVAL-11) [default]
  --milestone <M0|M1|M2|M3|M4|M5> Run M0 structural gate + required evals for a Vertical Slice milestone
  --eval <EVAL-01[,EVAL-11]>    Run one or more specific Golden Evals (repeatable)
  --json                        Emit JSON report instead of pretty console summary
  --format <pretty|json>        Select output format (default: pretty)
  -h, --help                    Show this help message
`.trim();

export async function runCli(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
): Promise<number> {
  try {
    const parsed = parseCliArgs(argv, env);
    if (parsed.showHelp) {
      console.log(USAGE);
      return 0;
    }

    const report = await runGoldenEvalSuite({
      registry: GOLDEN_EVAL_REGISTRY,
      filter: parsed.filter,
    });

    console.log(formatEvalReport(report, parsed.format));
    return report.allPassed ? 0 : 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[pjow/eval-suite] Error: ${msg}`);
    return 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error('[pjow/eval-suite] Fatal error:', err);
      process.exitCode = 1;
    });
}
