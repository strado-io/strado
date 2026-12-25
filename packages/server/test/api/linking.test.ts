import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../../src/shell';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let worktreesDir: string;
let app: App;
let targetPath: string;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo({ 'package.json': '{}', 'package-lock.json': '{}' }));
  await fs.mkdir(path.join(repo, 'node_modules'));
  ({ app, worktreesDir } = await appWithRepo({ tmp, repo }));

  targetPath = path.join(worktreesDir, 'FD-9_thing');
  await exec('git', ['-C', repo, 'worktree', 'add', targetPath, '-b', 'FD-9_thing', 'main']);
  await fs.writeFile(path.join(targetPath, 'package-lock.json'), '{}');
});

afterEach(() => closeApp(app, tmp));

describe('linking', () => {
  it('links node_modules', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(targetPath)}/link`,
      payload: { sourceWorktree: repo, replace: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().warnings).toEqual([]);
  });

  it('unlinks node_modules', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(targetPath)}/link`,
      payload: { sourceWorktree: repo, replace: false },
    });
    const res = await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(targetPath)}/unlink`,
    });
    expect(res.statusCode).toBe(204);
  });

  it('relinks to another source, and leaves a real directory alone', async () => {
    const url = `/api/w/default/worktrees/${encodeURIComponent(targetPath)}`;
    const other = path.join(worktreesDir, 'other');
    await exec('git', ['-C', repo, 'worktree', 'add', other, '-b', 'other', 'main']);
    await fs.mkdir(path.join(other, 'node_modules'));
    await app.inject({ method: 'POST', url: `${url}/link`, payload: { sourceWorktree: repo } });

    const res = await app.inject({ method: 'POST', url: `${url}/relink`, payload: { sourceWorktree: other } });
    expect(res.statusCode).toBe(200);
    expect(await fs.readlink(path.join(targetPath, 'node_modules'))).toBe(path.join(other, 'node_modules'));

    await fs.unlink(path.join(targetPath, 'node_modules'));
    await fs.mkdir(path.join(targetPath, 'node_modules'));
    const real = await app.inject({ method: 'POST', url: `${url}/relink`, payload: { sourceWorktree: other, replace: true } });
    expect(real.json().error.code).toBe('NOT_SYMLINK');
  });

  it('refuses to unlink a real directory', async () => {
    await fs.mkdir(path.join(targetPath, 'node_modules'));
    const res = await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(targetPath)}/unlink`,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('NOT_SYMLINK');
  });
});
