import { describe, expect, it } from 'vitest';
import { listenOnPort, runHook, type Hit } from '../helpers/hooks';

/** Runs the hook for a finished turn in /tmp/wt-a. */
async function turnComplete(env: Record<string, string>, event: Record<string, string> = {}) {
  const hits: Hit[] = [];
  const port = await listenOnPort(hits);
  const code = await runHook(
    'codex-notify-hook.mjs',
    [String(port), '/tmp/wt-a', JSON.stringify({ type: 'agent-turn-complete', ...event })],
    env,
  );
  return { code, bodies: hits.map((h) => h.body) };
}

describe('codex-notify-hook', () => {
  it('POSTs waiting on agent-turn-complete', async () => {
    expect(await turnComplete({})).toEqual({ code: 0, bodies: [{ cwd: '/tmp/wt-a', status: 'waiting' }] });
  });

  it('forwards the Codex thread id for clean rollout lookup', async () => {
    expect((await turnComplete({ STRADO_SESSION_ID: '5' }, { 'thread-id': 'codex-thread-id' })).bodies).toEqual([{
      cwd: '/tmp/wt-a', status: 'waiting', sessionId: '5', providerSessionId: 'codex-thread-id',
    }]);
  });

  it('namespaces completion from Codex launched inside Shell', async () => {
    expect((await turnComplete({ STRADO_SESSION_ID: '3', STRADO_SESSION_MODE: 'shell' })).bodies)
      .toEqual([{ cwd: '/tmp/wt-a', status: 'waiting', sessionId: 'shell:3' }]);
  });
});
