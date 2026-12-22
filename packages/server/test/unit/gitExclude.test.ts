import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../../src/shell';
import { addGitExclude, gitPath } from '../../src/services/gitExclude';

let tmp: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitexcl-')));
  await exec('git', ['init', '-q', tmp]);
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

describe('addGitExclude', () => {
  it('appends the pattern once (idempotent)', async () => {
    await addGitExclude(tmp, '.strado-uploads/');
    await addGitExclude(tmp, '.strado-uploads/');
    const content = await fs.readFile(path.join(tmp, '.git', 'info', 'exclude'), 'utf8');
    const hits = content.split('\n').filter((l) => l.trim() === '.strado-uploads/');
    expect(hits).toHaveLength(1);
  });

  it('does not throw outside a git repo', async () => {
    const plain = await fs.mkdtemp(path.join(os.tmpdir(), 'plain-'));
    await expect(addGitExclude(plain, '.x/')).resolves.toBeUndefined();
    await fs.rm(plain, { recursive: true, force: true });
  });

  it('gitPath asks git once per worktree, and again when the repo was made anew elsewhere', async () => {
    const args = ['--git-path', 'info/exclude'];
    const at = await gitPath(tmp, args);
    expect(at).toBe(path.join(tmp, '.git', 'info', 'exclude'));
    const PATH = process.env.PATH;
    process.env.PATH = '/nonexistent'; // git can't be started: the answer is remembered
    try { expect(await gitPath(tmp, args)).toBe(at); } finally { process.env.PATH = PATH; }
    await fs.rm(path.join(tmp, '.git'), { recursive: true });
    await expect(gitPath(tmp, args)).rejects.toThrow();
  });
});
