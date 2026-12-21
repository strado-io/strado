// The Files tab's create route: this machine only, inside the worktree, never over a file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../shell.js';
import { buildApp, buildDeps } from '../app.js';
import { VIA_RELAY_HEADER } from './appControl.js';

let tmp: string;
let repo: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'files-route-')));
  repo = path.join(tmp, 'repo');
  await fs.mkdir(repo);
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  await fs.writeFile(path.join(repo, 'a.txt'), 'a\n');
  const deps = await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'home') });
  app = await buildApp(deps);
  const res = await app.inject({
    method: 'POST',
    url: '/api/w/default/repos',
    payload: { id: 'r', name: 'R', path: repo, projectSubdir: null, startCommand: 'true', defaultPort: 9100, editor: 'code' },
  });
  expect(res.statusCode).toBeLessThan(300);
});

afterEach(async () => {
  await app.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

const url = () => `/api/w/default/worktrees/${encodeURIComponent(repo)}/files/create`;
const post = (payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: url(), payload: payload as Record<string, unknown>, headers: { host: '127.0.0.1:7877', ...headers } });

describe('POST files/create', () => {
  it('creates the file (and its folders) and returns its path, version and size', async () => {
    const res = await post({ path: 'src/new.ts', text: 'x\n' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ path: 'src/new.ts', size: 2 });
    expect(res.json().version).toMatch(/^[0-9a-f]{64}$/);
    expect(await fs.readFile(path.join(repo, 'src/new.ts'), 'utf8')).toBe('x\n');
    const empty = await post({ path: 'empty.md' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ path: 'empty.md', size: 0 });
  });

  it('409 when something is already there; 400 outside the worktree or into .git', async () => {
    const taken = await post({ path: 'a.txt' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.code).toBe('CONFLICT');
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('a\n');
    expect((await post({ path: '../out.txt' })).statusCode).toBe(400);
    expect((await post({ path: '.git/x' })).statusCode).toBe(400);
    expect((await post({ path: '' })).statusCode).toBe(400);
    expect((await post({ path: 'a', extra: 1 })).statusCode).toBe(400);
  });

  it('this machine only: a relayed window or another origin is refused', async () => {
    expect((await post({ path: 'r.txt' }, { [VIA_RELAY_HEADER]: '1' })).statusCode).toBe(403);
    expect((await post({ path: 'o.txt' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
    await expect(fs.stat(path.join(repo, 'r.txt'))).rejects.toThrow();
    await expect(fs.stat(path.join(repo, 'o.txt'))).rejects.toThrow();
  });
});
