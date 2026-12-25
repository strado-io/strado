import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { installOpencodePlugin, piExtensionPath } from '../../src/services/claudeHooks';

let dir: string;
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'oc-'));
});
afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

// Pi loads its status extension by path (`pi -e <path>`) rather than from a
// copy inside the worktree, so the launch command is only correct as long as
// the file it names actually ships.
describe('piExtensionPath', () => {
  it('names a shipped extension that posts to the pi status route', async () => {
    const p = piExtensionPath();
    expect(fs.existsSync(p)).toBe(true);
    const body = await fsp.readFile(p, 'utf8');
    expect(body).toContain('/api/pi/status');
    expect(body).toContain('agent_settled');
  });

  it('writes nothing into the worktree', async () => {
    expect(fs.existsSync(path.join(dir, '.pi'))).toBe(false);
  });
});

describe('installOpencodePlugin', () => {
  it('writes the plugin into <worktree>/.opencode/plugin', async () => {
    await installOpencodePlugin(dir, false);
    const p = path.join(dir, '.opencode', 'plugin', 'strado-opencode-status.js');
    expect(fs.existsSync(p)).toBe(true);
    const body = await fsp.readFile(p, 'utf8');
    expect(body).toContain('/api/opencode/status');
  });

  it('gives OpenCode 1 functions only (it calls every export) and OpenCode 2 its default object', async () => {
    const load = async (v2: boolean) => {
      const at = path.join(dir, String(v2));
      await installOpencodePlugin(at, v2);
      const copy = path.join(at, 'plugin.mjs');
      await fsp.copyFile(path.join(at, '.opencode', 'plugin', 'strado-opencode-status.js'), copy);
      return await import(copy) as Record<string, unknown>;
    };
    const v1 = await load(false);
    expect(Object.keys(v1)).toEqual(['StradoStatus']);
    expect(typeof v1.StradoStatus).toBe('function');
    expect((await load(true)).default).toEqual({ id: 'strado-status', setup: expect.any(Function) });
  });

  it('OpenCode 1: a helper agent\'s session never reports for the tab', async () => {
    const { StradoStatus } = await import('../../hooks/strado-opencode-status.js');
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { const b = JSON.parse(init.body); posts.push(`${b.status} ${b.providerSessionId}`); }));
    vi.stubEnv('STRADO_STATUS_PORT', '1'); vi.stubEnv('STRADO_WORKTREE', '/w'); vi.stubEnv('STRADO_SERVER_SOCKET', '');
    try {
      const client = { session: { get: async ({ path: { id } }: { path: { id: string } }) => {
        if (id === 'unknown') throw new Error('gone');
        return { data: id === 'helper' ? { id, parentID: 'main' } : { id } };
      } } };
      const plugin = await StradoStatus({ client });
      const idle = (sessionID: string) => plugin.event({ event: { type: 'session.idle', properties: { sessionID } } });
      await plugin['chat.message']({ sessionID: 'main' });
      await vi.waitFor(() => expect(posts).toHaveLength(1));
      await plugin['chat.message']({ sessionID: 'helper' });
      await idle('helper');
      await idle('main');
      await idle('unknown');
      expect(posts).toEqual(['working main', 'waiting main', 'waiting unknown']);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it('OpenCode 2: works from the first turn started to the last one ended, subagents included, as the first session', async () => {
    const { default: plugin } = await import('../../hooks/strado-opencode-status.js');
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { posts.push(JSON.parse(init.body)); }));
    vi.stubEnv('STRADO_STATUS_PORT', '1'); vi.stubEnv('STRADO_WORKTREE', '/w'); vi.stubEnv('STRADO_SESSION_ID', '2');
    vi.stubEnv('STRADO_SESSION_MODE', ''); vi.stubEnv('STRADO_SERVER_SOCKET', '');
    try {
      const at = (name: string, sessionID: string) => ({ type: `session.${name}`, data: { sessionID } });
      const seen: number[] = [];
      let finished = () => {};
      const all = new Promise<void>((r) => { finished = r; });
      const events = [
        { type: 'agent.updated', data: {} }, { type: 'location.shutdown' },
        at('execution.started', 'main'), at('execution.started', 'helper'), at('execution.succeeded', 'helper'), at('execution.interrupted', 'main'),
        at('execution.succeeded', 'main'), // a second end is not a second turn
        at('execution.started', 'main'), at('execution.failed', 'main'),
      ];
      await plugin.setup({ event: { subscribe: () => (async function* () {
        for (const e of events) { yield e; seen.push(posts.length); }
        finished();
      })() } });
      await all;
      const post = (status: string) => ({ cwd: '/w', status, sessionId: '2', providerSessionId: 'main' });
      expect(posts).toEqual([post('working'), post('waiting'), post('working'), post('waiting')]);
      expect(seen).toEqual([0, 0, 1, 1, 1, 2, 2, 3, 4]);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });
});
