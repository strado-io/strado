#!/usr/bin/env node
// Codex notify hook. Wired via `codex -c notify=["node", <this>, <port>, <cwd>]`;
// codex appends one JSON argument describing the notification. On
// agent-turn-complete we report the worktree as waiting for input.
// Never blocks codex: ~1s timeout, errors swallowed, always exits 0.

import { requestJson } from './lib/transport.mjs';

async function main() {
  const port = process.argv[2] || '7777';
  const cwd = process.argv[3];
  const payloadRaw = process.argv[4];
  if (!cwd || !payloadRaw) return;

  let payload;
  try {
    payload = JSON.parse(payloadRaw);
  } catch {
    return;
  }
  if (payload?.type !== 'agent-turn-complete') return;

  // Injected into the PTY env by the server (codex spawns us as a child, so
  // it's inherited); identifies WHICH Codex tab of the worktree this is.
  const rawSessionId = process.env.STRADO_SESSION_ID;
  const sessionId = rawSessionId && process.env.STRADO_SESSION_MODE === 'shell'
    ? `shell:${rawSessionId}`
    : rawSessionId;
  const providerSessionId = payload['thread-id'] ?? payload.thread_id ?? payload.threadId;
  const body = JSON.stringify({
    cwd,
    status: 'waiting',
    ...(sessionId ? { sessionId } : {}),
    ...(typeof providerSessionId === 'string' ? { providerSessionId } : {}),
  });

  const socketPath = process.env.STRADO_SERVER_SOCKET;
  await requestJson({ socketPath, port, urlPath: '/api/codex/status', body }).catch(() => {}); // server down or slow
}

main().finally(() => process.exit(0));
