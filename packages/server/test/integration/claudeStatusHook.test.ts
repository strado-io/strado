import { describe, expect, it } from 'vitest';
import { listenOnPort, runHook, type Hit } from '../helpers/hooks';

const SCRIPT = 'claude-status-hook.mjs';

describe('claude-status-hook', () => {
  it('POSTs {cwd,status} to the status endpoint and exits 0', async () => {
    const hits: Hit[] = [];
    const port = await listenOnPort(hits);
    const code = await runHook(SCRIPT, ['working', String(port)], { CLAUDE_PROJECT_DIR: '/tmp/wt-a' });
    expect(code).toBe(0);
    expect(hits).toEqual([{ url: '/api/claude/status', body: { cwd: '/tmp/wt-a', status: 'working' } }]);
  });

  it('forwards Claude session metadata for clean transcript lookup', async () => {
    const hits: Hit[] = [];
    const port = await listenOnPort(hits);
    await runHook(SCRIPT, ['idle', String(port)], { STRADO_SESSION_ID: '4' }, {
      cwd: '/tmp/wt-a', session_id: 'claude-provider-id', transcript_path: '/tmp/claude-provider-id.jsonl',
    });
    expect(hits[0]!.body).toEqual({
      cwd: '/tmp/wt-a', status: 'idle', sessionId: '4',
      providerSessionId: 'claude-provider-id', transcriptPath: '/tmp/claude-provider-id.jsonl',
    });
  });

  it('namespaces a hook inherited by an agent launched from Shell', async () => {
    const hits: Hit[] = [];
    const port = await listenOnPort(hits);
    await runHook(SCRIPT, ['working', String(port)], {
      CLAUDE_PROJECT_DIR: '/tmp/wt-a', STRADO_SESSION_ID: '3', STRADO_SESSION_MODE: 'shell',
    });
    expect(hits[0]!.body).toEqual({ cwd: '/tmp/wt-a', status: 'working', sessionId: 'shell:3' });
  });

  it('exits 0 even when no server is listening', async () => {
    // Port 1 is privileged/closed; connection refused → must still exit 0.
    const code = await runHook(SCRIPT, ['idle', '1'], { CLAUDE_PROJECT_DIR: '/tmp/wt-b' });
    expect(code).toBe(0);
  });
});
