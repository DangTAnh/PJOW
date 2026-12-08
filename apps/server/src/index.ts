import { fileURLToPath } from 'node:url';
import { PjowGameServer } from './engine/game-server.js';

// Chronicle persistence & Temporal Fog of War
export * from './chronicle/repository.js';

// RoomActor concurrency engine & RoomEntrySnapshot builder
export * from './room/room-entry-snapshot.js';
export * from './room/room-actor.js';

// Transport abstraction, 24-char lookahead stream splitter & WebSocketSpaAdapter
export * from './transport/stream-splitter.js';
export * from './transport/transport-adapter.js';
export * from './transport/websocket-spa-adapter.js';

// LlmClient layer, Prompt Caching, Multi-Provider Router & Offline Mock
export * from './llm/types.js';
export * from './llm/single-provider-client.js';
export * from './llm/multi-provider-router.js';
export * from './llm/mock-llm-client.js';

// Security, Prompt Guard, M-Rated Moderation & Access Control
export * from './security/prompt-guard.js';
export * from './security/moderation.js';
export * from './security/access-control.js';

// Token Economics, Redis Token Bucket, Spend Circuit Breaker & Usage Ledger
export * from './economics/token-bucket.js';
export * from './economics/spend-circuit-breaker.js';
export * from './economics/usage-ledger.js';

// Diegetic Onboarding & First-15-Minute Retention
export * from './onboarding/diegetic-onboarding.js';

// Stage-0 Hidden Router, StateDiffPatch Validator & Full Game Server Orchestrator
export * from './engine/stage0-router.js';
export * from './engine/game-server.js';

// Standalone entrypoint when launched via `npm run dev:server` / `tsx src/index.ts`
const isDirectExecution =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  const port = Number(process.env['PORT'] ?? 8080);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const server = new PjowGameServer({ port, host });
  server
    .start()
    .then(({ url }) => {
      console.log(`[pjow/server] WebSocketSpaAdapter listening at ${url}`);
    })
    .catch((err) => {
      console.error('[pjow/server] Failed to start:', err);
      process.exitCode = 1;
    });
}
