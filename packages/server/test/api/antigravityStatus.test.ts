import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exec } from '../../src/shell';
import { buildApp, buildDeps } from '../../src/app';
import { antigravityKey, shellKey } from '../../src/services/terminalManager';

let tmp: string;
let repo: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'api-agy-')));
  repo = path.join(tmp, 'repo');
  const worktreesDir = path.join(tmp, 'home', 'worktrees', 'r');
  await fs.mkdir(repo);
  await fs.mkdir(worktreesDir, { recursive: true });
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  await exec('git', ['config', 'user.email', 'x@y.z'], { cwd: repo });
  await exec('git', ['config', 'user.name', 'x'], { cwd: repo });
  await fs.writeFile(path.join(repo, 'f'), '1');
  await exec('git', ['add', '.'], { cwd: repo });
  await exec('git', ['commit', '-q', '-m', 'i'], { cwd: repo });

  const deps = await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'home') });
  app = await buildApp(deps);
  await app.inject({
    method: 'POST',
    url: '/api/w/default/repos',
    payload: {
      id: 'r', name: 'R', path: repo,
      projectSubdir: null, startCommand: 'true', defaultPort: 9100, editor: 'code',
    },
  });
});

afterEach(async () => {
  await app.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

// What agy prints in its tab, through a real pty (services/antigravityStatus.ts has the cases).
const says = (state: string) => `printf '\\033]7501;state=${state}:app=antigravity\\033\\\\'; sleep 0.4`;
const row = async () => (await app.inject({ method: 'GET', url: '/api/w/default/worktrees' })).json().worktrees.find((w: any) => w.path === repo);

describe('Antigravity status', () => {
  it('is read from the tab’s own output, listed with the worktree, and gone with the tab', async () => {
    // Always present: its absence on a runner means "too old for Antigravity".
    expect(await row()).toMatchObject({ hasAntigravitySession: false, antigravitySessions: [], antigravityStatusById: {} });
    const key = antigravityKey(repo, '2');
    await app.deps.terminal.ensure(key, repo, { file: '/bin/sh', args: ['-c', `${says('idle')}; ${says('working')}; ${says('blocked:kind=permission')}; sleep 30`] });
    await vi.waitFor(() => expect(app.deps.antigravityStatus.sessions(repo)).toEqual({ '2': 'waiting' }), { timeout: 5_000 });
    expect(await row()).toMatchObject({ hasAntigravitySession: true, antigravitySessions: ['2'], antigravityStatus: 'waiting', antigravityStatusById: { '2': 'waiting' } });
    const res = await app.inject({ method: 'DELETE', url: `/api/w/default/worktrees/${encodeURIComponent(repo)}/sessions/antigravity?id=2` });
    expect(res.statusCode).toBe(204);
    await vi.waitFor(() => expect(app.deps.terminal.status(key).status).toBe('exited'));
    expect(app.deps.antigravityStatus.sessions(repo)).toEqual({});
  });

  it('one typed in a Shell counts from when the launcher opens it until it closes', async () => {
    const post = (status: string, sessionId = 'shell:4') => app.inject({ method: 'POST', url: '/api/antigravity/status', payload: { cwd: repo, status, sessionId } });
    expect((await post('idle')).statusCode).toBe(404); // no such Shell
    await app.deps.terminal.ensure(shellKey(repo, '4'), repo, { file: '/bin/sh', args: ['-c', `sleep 1; ${says('working')}; sleep 30`] });
    expect((await post('idle', '4')).statusCode).toBe(400);
    expect((await post('idle')).statusCode).toBe(200);
    await vi.waitFor(() => expect(app.deps.antigravityStatus.sessions(repo)).toEqual({ 'shell:4': 'working' }), { timeout: 5_000 });
    await post('closed');
    expect(app.deps.antigravityStatus.sessions(repo)).toEqual({});
  });

  it('closing a kind of tab this version doesn’t know is refused, never taken for Claude', async () => {
    const kill = vi.spyOn(app.deps.terminal, 'kill');
    const res = await app.inject({ method: 'DELETE', url: `/api/w/default/worktrees/${encodeURIComponent(repo)}/sessions/newagent` });
    expect(res.statusCode).toBe(400);
    expect(kill).not.toHaveBeenCalled();
  });
});
