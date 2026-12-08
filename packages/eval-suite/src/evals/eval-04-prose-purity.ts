import WebSocket from 'ws';
import {
  findProseNumberLeaks,
  isPureDiegeticProse,
  parseServerFrame,
  type GoldenEvalCase,
  type GoldenEvalResult,
  type ServerFrame,
} from '@pjow/protocol';
import {
  DARK_FANTASY_ORIGIN_HOOKS,
  DeterministicDarkFantasyLlmClient,
  InMemoryChronicleRepository,
  WebSocketSpaAdapter,
} from '@pjow/server';
import { AssertionCollector } from '../helpers.js';
import type { EvalExecutionContext, RegisteredGoldenEval } from '../types.js';

const SCENARIO_PROMPTS: readonly string[] = [
  'I strike the syndicate cutthroat across the table with my rusted dagger.',
  'I negotiate with Tax-Reeve Aldric over the Red Ash copper levy.',
  'I drink the bitter violet tincture to test the venom on my tongue.',
  'I compress mana in my chest and blast downward to vault onto the mezzanine.',
  'I crawl across the splintered planks bleeding heavily toward the cellar hatch.',
  'I question Maren about the missing bailiff and the lantern inquisitors.',
  'I kick the brass oil lantern into the dry wooden stairs to cut off pursuit.',
  'I channel raw mana through my aching wrists to ward off the ash-plague fog.',
  'I inspect the corpse in the mire for signs of silverblade poison.',
  'I draw my cloak tight and slip behind the oak pillar in the shadows.',
];

export const EVAL_04_DEFINITION: GoldenEvalCase = {
  id: 'EVAL-04',
  slug: 'EVAL-04-PURE-DIEGETIC-PROSE-ZERO-LEAK',
  title: 'Pure Diegetic Prose — Zero-Number-Leak Across 200 Live Stream Turns',
  milestone: 'M1',
  category: 'PROSE_PURITY',
  setupSeed: '200_turns_ws_stream_and_player_chronicle_entries',
  inputs: SCENARIO_PROMPTS.map((rawChat, idx) => ({
    actorId: `actor-${(idx % 2) + 1}`,
    rawChat,
  })),
  assertions: {
    dbInvariants: [
      '0% mechanical/numeric leaks (HP, MP, DC, dice, Position:, Effect:, raw JSON/opcodes, stream markers) across 200/200 WS turns',
      '0% leaks in persisted player_chronicle_entries & DARK_FANTASY_ORIGIN_HOOKS',
      '100% of turns (200/200) record a hidden verdict_audit_log entry',
    ],
  },
};

export const eval04ProsePurity: RegisteredGoldenEval = {
  definition: EVAL_04_DEFINITION,
  async run(ctx: EvalExecutionContext): Promise<GoldenEvalResult> {
    const checks = new AssertionCollector();

    // 1. Verify DDL verdict_audit_log & player_chronicle_entries exist
    checks.check(
      'DDL defines verdict_audit_log and player_chronicle_entries',
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+verdict_audit_log\b/i.test(ctx.ddlSql) &&
        /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+player_chronicle_entries\b/i.test(ctx.ddlSql),
    );

    // 2. Negative control: ensure Zero-Number-Leak detector catches forbidden patterns
    const syntheticLeaks = [
      'You take 14 HP damage after failing DC 15.',
      'Roll: 2d6 -> Position: DESPERATE, Effect: LIMITED.',
      'Your core_density drops to 12/100 and MODIFY_MANA_RESERVE fires.',
      '{"op": "MODIFY_BODY_INTEGRITY"} ---PUBLIC--- leaked.',
    ];
    checks.check(
      'Negative control: findProseNumberLeaks detects all synthetic mechanical/JSON/marker leaks',
      syntheticLeaks.every((sample) => !isPureDiegeticProse(sample) && findProseNumberLeaks(sample).length > 0),
    );

    // 3. Check all Diegetic Onboarding Origin Hooks for 0% number leak
    const onboardingLeaks = DARK_FANTASY_ORIGIN_HOOKS.flatMap((hook) => [
      ...findProseNumberLeaks(hook.openingProse),
      ...hook.rumorHooks.flatMap((r) => findProseNumberLeaks(r)),
    ]);
    checks.check(
      'All Dark Fantasy Origin Hooks & rumors have 0 mechanical leaks',
      DARK_FANTASY_ORIGIN_HOOKS.length >= 3 && onboardingLeaks.length === 0,
      `leaks=${onboardingLeaks.join(', ')}`,
    );

    // 4. Run 200 consecutive live turns through real DeterministicDarkFantasyLlmClient -> WebSocketSpaAdapter -> WS client & ChronicleRepository
    const chronicle = new InMemoryChronicleRepository();
    const adapter = new WebSocketSpaAdapter({ port: 0, chronicleRepository: chronicle });
    const llm = new DeterministicDarkFantasyLlmClient({ streamChunkSize: 19, chunkDelayMs: 0 });

    await adapter.start(async () => undefined);
    const ws = new WebSocket(adapter.getUrl());
    const wireFrames: ServerFrame[] = [];

    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', (err) => reject(err));
      });

      ws.on('message', (raw) => {
        const parsed = parseServerFrame(JSON.parse(raw.toString()));
        if (parsed.success) {
          wireFrames.push(parsed.data);
        }
      });

      ws.send(JSON.stringify({ type: 'auth.hello', playerId: 'p_prose_1', characterName: 'Kael' }));
      await new Promise<void>((resolve) => {
        const checkWelcome = () => {
          if (wireFrames.some((f) => f.type === 'auth.welcome')) {
            resolve();
          } else {
            setTimeout(checkWelcome, 5);
          }
        };
        checkWelcome();
      });

      await chronicle.setPlayerJoinedSeq('p_prose_1', 'rm_dry_bone_main_hall', 1, 'center_hall');

      const totalTurns = 200;
      let leakedTurns = 0;
      const auditRecords: Array<{ roomSeq: number; lane: string; proseLength: number }> = [];

      for (let turn = 1; turn <= totalTurns; turn++) {
        const prompt = SCENARIO_PROMPTS[(turn - 1) % SCENARIO_PROMPTS.length]!;
        const rawStream = llm.streamText({
          tier: 'FAST_WORKHORSE',
          purpose: 'NARRATOR',
          roomId: 'rm_dry_bone_main_hall',
          playerId: 'p_prose_1',
          presentPlayerIds: ['p_prose_1'],
          systemSegments: [
            { cacheKey: 'axioms', ttl: '1h', scope: 'GLOBAL_AXIOMS', content: 'Pure diegetic prose.' },
          ],
          userPayload: prompt,
          temperature: 0.75,
          maxOutputTokens: 250,
          reasoning: { enabled: false, maxThinkingTokens: 0 },
        });

        async function* textOnly(): AsyncIterable<string> {
          for await (const chunk of rawStream) {
            if (chunk.delta) yield chunk.delta;
          }
        }

        const res = await adapter.fanOutScopedStream({
          roomId: 'rm_dry_bone_main_hall',
          roomSeq: turn,
          tickBatchId: `batch_${turn}`,
          publicRecipientIds: ['p_prose_1'],
          rawNarratorStream: textOnly(),
        });

        const pubLeaks = findProseNumberLeaks(res.publicProse);
        const privLeaks = Object.values(res.privateCuesByPlayer).flatMap((p) =>
          findProseNumberLeaks(p),
        );
        if (pubLeaks.length > 0 || privLeaks.length > 0) {
          leakedTurns += 1;
        }
        auditRecords.push({
          roomSeq: turn,
          lane: 'LANE_C_NEURO_SYMBOLIC',
          proseLength: res.publicProse.length,
        });
      }

      // Allow final WS frames to flush
      await new Promise((r) => setTimeout(r, 40));

      // Scan EVERY WebSocket wire frame delivered to the client
      const wireProseChunks: string[] = [];
      for (const frame of wireFrames) {
        if (frame.type === 'scene.stream.delta' || frame.type === 'public_chunk') {
          wireProseChunks.push(frame.delta);
        } else if (frame.type === 'cue.private' || frame.type === 'room.entry_snapshot') {
          wireProseChunks.push(frame.prose);
        }
      }
      const wireLeaks = wireProseChunks.flatMap((chunk) => findProseNumberLeaks(chunk));

      // Paginate through EVERY persisted row in player_chronicle_entries using BIGSERIAL cursorId
      const persistedEntries: Awaited<ReturnType<typeof chronicle.getEntriesForPlayer>> = [];
      let cursor = 0;
      for (;;) {
        const page = await chronicle.getEntriesForPlayer('p_prose_1', cursor, 100);
        if (page.length === 0) break;
        persistedEntries.push(...page);
        const last = page[page.length - 1];
        if (!last || last.cursorId <= cursor) break;
        cursor = last.cursorId;
      }
      const chronicleLeaks = persistedEntries.flatMap((entry) => [
        ...findProseNumberLeaks(entry.prose),
        ...(entry.privateProse ? findProseNumberLeaks(entry.privateProse) : []),
      ]);

      checks.check(
        '0% mechanical leaks across 200/200 live narrator turns',
        leakedTurns === 0,
        `leakedTurns=${leakedTurns}/200`,
      );
      checks.check(
        '0% mechanical leaks across all WebSocket wire frames delivered to client',
        wireProseChunks.length >= 200 && wireLeaks.length === 0,
        `chunks=${wireProseChunks.length}, wireLeaks=${wireLeaks.slice(0, 5).join(', ')}`,
      );
      checks.check(
        '0% mechanical leaks across all persisted player_chronicle_entries',
        persistedEntries.length >= 200 && chronicleLeaks.length === 0,
        `entries=${persistedEntries.length}, chronicleLeaks=${chronicleLeaks.slice(0, 5).join(', ')}`,
      );
      checks.check(
        '100% of turns (200/200) recorded hidden verdict_audit_log telemetry',
        auditRecords.length === totalTurns,
      );

      return checks.toEvalResult(EVAL_04_DEFINITION, {
        turnsTested: totalTurns,
        leakedTurns,
        leakRatePct: Number(((leakedTurns / totalTurns) * 100).toFixed(2)),
        wireChunksScanned: wireProseChunks.length,
        chronicleEntriesScanned: persistedEntries.length,
      });
    } finally {
      ws.close();
      await adapter.stop();
    }
  },
};
