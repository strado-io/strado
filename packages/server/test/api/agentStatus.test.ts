import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exec } from '../../src/shell';
import { buildApp, buildDeps } from '../../src/app';
import { shellKey } from '../../src/services/terminalManager';

let tmp: string;
let repo: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'api-status-')));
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

describe.each(['codex', 'opencode', 'pi'] as const)('POST /api/%s/status', (mode) => {
  const url = `/api/${mode}/status`;
  const store = () => app.deps[`${mode}Status`];

  it('keys status by sessionId and aggregates across sessions', async () => {
    await app.inject({
      method: 'POST',
      url,
      payload: { cwd: repo, status: 'working', sessionId: '2' },
    });
    await app.inject({
      method: 'POST',
      url,
      payload: { cwd: repo, status: 'waiting' }, // session 1 (default)
    });
    expect(store().get(repo)).toBe('working');
    expect(store().sessions(repo)).toEqual({ '2': 'working', '1': 'idle' });
  });

  it('maps a Strado tab to the agent\'s session', async () => {
    await app.inject({
      method: 'POST', url,
      payload: {
        cwd: repo, status: 'waiting', sessionId: '2', providerSessionId: 'agent-id',
        transcriptPath: '/tmp/agent-id.jsonl',
      },
    });
    expect(await app.deps.agentSessions.get(mode, repo, '2')).toMatchObject({
      providerSessionId: 'agent-id', transcriptPath: '/tmp/agent-id.jsonl',
    });
  });

  it('surfaces the status by tab on the worktrees listing', async () => {
    await app.inject({
      method: 'POST',
      url,
      payload: { cwd: repo, status: 'waiting', sessionId: '2' },
    });
    const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
    const row = res.json().worktrees.find((w: any) => w.path === repo);
    expect(row[`${mode}StatusById`]).toEqual({ '2': 'idle' });
    expect(row[`${mode}Sessions`]).toEqual([]);
  });

  it('accepts a Shell-hosted agent session and drops it on close', async () => {
    await app.inject({ method: 'POST', url, payload: { cwd: repo, status: 'waiting', sessionId: 'shell:4' } });
    expect(store().sessions(repo)['shell:4']).toBe('idle');
    const res = await app.inject({ method: 'POST', url, payload: { cwd: repo, status: 'closed', sessionId: 'shell:4' } });
    expect(res.statusCode).toBe(200);
    expect(store().sessions(repo)).not.toHaveProperty('shell:4');
  });

  it('a Shell that exits with no tab attached drops the agent it hosted (the next Shell 4 is a plain shell)', async () => {
    const key = shellKey(repo, '4');
    await app.deps.terminal.ensure(key, repo, { file: 'sleep', args: ['30'] });
    // The launcher registered the agent, then the shell was killed with it: no 'closed' ever came.
    await app.inject({ method: 'POST', url, payload: { cwd: repo, status: 'waiting', sessionId: 'shell:4' } });
    app.deps.terminal.kill(key);
    await vi.waitFor(() => expect(store().sessions(repo)).not.toHaveProperty('shell:4'));
  });

  it('a finished turn is idle, not "needs you", and says when it finished', async () => {
    const post = (body: Record<string, unknown>) => app.inject({ method: 'POST', url, payload: { cwd: repo, sessionId: '7', ...body } });
    await post({ status: 'idle' });
    expect(store().finishedAt(repo, '7')).toBeNull();
    await post({ status: 'waiting' });
    expect(store().sessions(repo)['7']).toBe('idle');
    expect(store().finishedAt(repo, '7')).toBeGreaterThan(0);
  });

  it('a blocking prompt is "needs you"', async () => {
    await app.inject({ method: 'POST', url, payload: { cwd: repo, status: 'waiting', prompt: true, sessionId: '7' } });
    expect(store().sessions(repo)['7']).toBe('waiting');
    expect(store().finishedAt(repo, '7')).toBeNull();
  });
});
