import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { appTools } from '../../hooks/mcp/app.mjs';
// @ts-expect-error plain ESM module without types
import { intercomTools } from '../../hooks/mcp/intercom.mjs';

type Turn = { turnIndex: number; endedAt: number; reply: string; replyTruncated: boolean };
type Tool = { name: string; run(args: Record<string, unknown>): Promise<{ content: { text: string }[] }> };

let server: http.Server | undefined;
afterEach(() => { server?.closeAllConnections(); server?.close(); });

/** The two routes agent_wait depends on; `lastTurn` is what the diary holds now. */
async function setup() {
  const state: { lastTurn: Turn | null; polls: number; onPoll?: () => void } = { lastTurn: null, polls: 0 };
  server = http.createServer((req, res) => {
    req.resume();
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/intercom/agents/spawn') {
      res.end(JSON.stringify({ agent: { agentId: 'claude-2@repo', alias: null, mode: 'claude', worktreePath: '/w' }, placement: { applied: true }, prompt: { queued: true } }));
      return;
    }
    if (req.url === '/api/intercom/messages') { res.end(JSON.stringify({ id: 'm1' })); return; }
    state.polls++;
    state.onPoll?.();
    res.end(JSON.stringify({ agentId: 'claude-2@repo', mode: 'claude', live: true, lifecycle: 'ready', lastTurn: state.lastTurn }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const env = { STRADO_STATUS_PORT: String((server.address() as AddressInfo).port), STRADO_AGENT_TOKEN: 't' };
  const wroteAt = new Map();
  const tools: Tool[] = [...intercomTools(env, wroteAt), ...appTools(env, wroteAt)];
  const call = async (name: string, args: Record<string, unknown>) =>
    (await tools.find((t) => t.name === name)!.run(args)).content[0]!.text;
  return { state, call };
}
const turn = (endedAt: number, reply: string): Turn => ({ turnIndex: endedAt, endedAt, reply, replyTruncated: false });

describe('agent_wait', () => {
  it('tells a spawned agent\'s turns from those of an earlier tab with its id, and from ones already returned', async () => {
    const { state, call } = await setup();
    // An earlier tab with the same id left a turn behind.
    state.lastTurn = turn(1, 'someone else');
    state.onPoll = () => { if (state.polls === 2) state.lastTurn = turn(spawned + 1000, 'done early'); };
    const spawned = Date.now();
    await call('agent_spawn', { mode: 'claude', prompt: 'hi' });
    expect(await call('agent_wait', { agent: 'claude-2@repo', timeoutMs: 5000 })).toBe('done early');
    // A follow-up that finished before the wait began.
    state.lastTurn = turn(spawned + 2000, 'done again');
    expect(await call('agent_wait', { agent: 'claude-2@repo', timeoutMs: 5000 })).toBe('done again');
  });

  it('returns at once when the first prompt was already answered', async () => {
    const { state, call } = await setup();
    await call('agent_spawn', { mode: 'claude', prompt: 'hi' });
    state.lastTurn = turn(Date.now() + 1000, 'done early');
    expect(await call('agent_wait', { agent: 'claude-2@repo', timeoutMs: 5000 })).toBe('done early');
    expect(state.polls).toBe(1);
  });

  it('after a second request, waits for its answer, not the first one read elsewhere', async () => {
    const { state, call } = await setup();
    const spawned = Date.now();
    await call('agent_spawn', { mode: 'claude', prompt: 'hi' });
    state.lastTurn = turn(spawned + 1, 'first answer');
    await new Promise((r) => setTimeout(r, 5));
    await call('intercom_send', { to: 'claude-2@repo', body: 'and now this', kind: 'request' });
    state.onPoll = () => { if (state.polls === 2) state.lastTurn = turn(Date.now() + 1, 'second answer'); };
    expect(await call('agent_wait', { agent: 'claude-2@repo', timeoutMs: 8000 })).toBe('second answer');
  }, 10_000);

  it('does not hand back an old turn of an agent it knows nothing about', async () => {
    const { state, call } = await setup();
    state.lastTurn = turn(1, 'old answer');
    state.onPoll = () => { if (state.polls === 2) state.lastTurn = turn(2, 'new answer'); };
    expect(await call('agent_wait', { agent: 'claude-2@repo', timeoutMs: 8000 })).toBe('new answer');
  }, 10_000);
});
