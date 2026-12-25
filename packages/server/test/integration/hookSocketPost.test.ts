// All three agent hooks, run the way a sandboxed session runs them: with
// STRADO_SERVER_SOCKET set. They must post the SAME payload to the SAME path
// as the loopback branch, and must not touch the port at all.
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listenOnPort, listenOnSocket, runHook, tempDir, type Hit } from '../helpers/hooks';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

describe('hooks with STRADO_SERVER_SOCKET set', () => {
  it('claude-status-hook posts status over the socket, not the port', async () => {
    const viaSocket: Hit[] = [];
    const viaPort: Hit[] = [];
    const socketPath = await listenOnSocket(viaSocket);
    const port = await listenOnPort(viaPort);

    const code = await runHook('claude-status-hook.mjs', ['working', String(port)], {
      CLAUDE_PROJECT_DIR: '/tmp/wt-a',
      STRADO_SESSION_ID: '2',
      STRADO_SERVER_SOCKET: socketPath,
    });

    expect(code).toBe(0);
    expect(viaSocket).toEqual([
      { url: '/api/claude/status', body: { cwd: '/tmp/wt-a', status: 'working', sessionId: '2' } },
    ]);
    expect(viaPort).toEqual([]);
  });

  it('codex-notify-hook posts waiting over the socket, not the port', async () => {
    const viaSocket: Hit[] = [];
    const viaPort: Hit[] = [];
    const socketPath = await listenOnSocket(viaSocket);
    const port = await listenOnPort(viaPort);

    const code = await runHook(
      'codex-notify-hook.mjs',
      [String(port), '/tmp/wt-a', JSON.stringify({ type: 'agent-turn-complete' })],
      { STRADO_SESSION_ID: '3', STRADO_SERVER_SOCKET: socketPath },
    );

    expect(code).toBe(0);
    expect(viaSocket).toEqual([
      { url: '/api/codex/status', body: { cwd: '/tmp/wt-a', status: 'waiting', sessionId: '3' } },
    ]);
    expect(viaPort).toEqual([]);
  });

  it('the hooks still exit 0 when nothing is listening on the socket', async () => {
    const dead = path.join(await tempDir(), 'api.sock'); // never created

    expect(
      await runHook('claude-status-hook.mjs', ['idle', '1'], {
        CLAUDE_PROJECT_DIR: '/tmp/wt-b',
        STRADO_SERVER_SOCKET: dead,
      }),
    ).toBe(0);
    expect(
      await runHook(
        'codex-notify-hook.mjs',
        ['1', '/tmp/wt-b', JSON.stringify({ type: 'agent-turn-complete' })],
        { STRADO_SERVER_SOCKET: dead },
      ),
    ).toBe(0);
  });

  it('the pi extension posts over the socket, not the port', async () => {
    const viaSocket: Hit[] = [];
    const viaPort: Hit[] = [];
    const socketPath = await listenOnSocket(viaSocket);
    const port = await listenOnPort(viaPort);

    const before = { ...process.env };
    cleanups.push(() => {
      process.env = before;
    });
    process.env.STRADO_WORKTREE = '/tmp/wt-a';
    process.env.STRADO_STATUS_PORT = String(port);
    process.env.STRADO_SESSION_ID = '4';
    process.env.STRADO_SESSION_MODE = 'shell';
    process.env.STRADO_SERVER_SOCKET = socketPath;

    const { default: stradoStatus } = await import('../../hooks/strado-pi-status');
    const handlers: Record<string, () => Promise<void>> = {};
    stradoStatus({ on: (name: string, fn: () => Promise<void>) => { handlers[name] = fn; } });
    await handlers.before_agent_start!();
    await handlers.agent_settled!();
    await handlers.session_shutdown!();

    expect(viaSocket).toEqual([
      { url: '/api/pi/status', body: { cwd: '/tmp/wt-a', status: 'working', sessionId: 'shell:4' } },
      { url: '/api/pi/status', body: { cwd: '/tmp/wt-a', status: 'waiting', sessionId: 'shell:4' } },
      { url: '/api/pi/status', body: { cwd: '/tmp/wt-a', status: 'closed', sessionId: 'shell:4' } },
    ]);
    expect(viaPort).toEqual([]);
  });

  it('the opencode plugin posts over the socket, not the port', async () => {
    const viaSocket: Hit[] = [];
    const viaPort: Hit[] = [];
    const socketPath = await listenOnSocket(viaSocket);
    const port = await listenOnPort(viaPort);

    const before = { ...process.env };
    cleanups.push(() => {
      process.env = before;
    });
    process.env.STRADO_STATUS_PORT = String(port);
    process.env.STRADO_WORKTREE = '/tmp/wt-a';
    process.env.STRADO_SESSION_ID = '4';
    process.env.STRADO_SESSION_MODE = 'shell';
    process.env.STRADO_SERVER_SOCKET = socketPath;

    const { StradoStatus } = await import('../../hooks/strado-opencode-status.js');
    const plugin = await StradoStatus();
    await plugin['chat.message']({ sessionID: 'opencode-provider-id' });
    await plugin.event({ event: { type: 'session.idle', properties: { sessionID: 'opencode-provider-id' } } });

    expect(viaSocket).toEqual([
      { url: '/api/opencode/status', body: { cwd: '/tmp/wt-a', status: 'working', sessionId: 'shell:4', providerSessionId: 'opencode-provider-id' } },
      { url: '/api/opencode/status', body: { cwd: '/tmp/wt-a', status: 'waiting', sessionId: 'shell:4', providerSessionId: 'opencode-provider-id' } },
    ]);
    expect(viaPort).toEqual([]);
  });
});
