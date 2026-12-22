import { chmod, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { editFileGuarded, writeFileGuarded } from './engine.js';

describe('editFileGuarded', () => {
  let file: string;
  beforeEach(async () => { file = path.join(await mkdtemp(path.join(tmpdir(), 'edit-')), 'c.json'); });

  it('loses none of many edits made at once, nor a whole-file write between them', async () => {
    await writeFile(file, '');
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => editFileGuarded(file, (t) => `${t}a${i};`)),
      writeFileGuarded(file, 'whole;'),
      ...Array.from({ length: 10 }, (_, i) => editFileGuarded(file, (t) => `${t}b${i};`)),
    ]);
    expect(await readFile(file, 'utf8')).toBe(`whole;${Array.from({ length: 10 }, (_, i) => `b${i};`).join('')}`);
  });

  it('gives null for a missing file and creates it private', async () => {
    expect(await editFileGuarded(file, (t) => (t === null ? 'new' : 'wrong'))).toBe(true);
    expect(await readFile(file, 'utf8')).toBe('new');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('writes nothing, and no backup, when unchanged, declined or thrown', async () => {
    await writeFile(file, 'x');
    expect(await editFileGuarded(file, (t) => t)).toBe(false);
    expect(await editFileGuarded(file, () => null)).toBe(false);
    await expect(editFileGuarded(file, () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(await readFile(file, 'utf8')).toBe('x');
    expect(await readdir(path.dirname(file))).toEqual(['c.json']);
    expect(await editFileGuarded(file, () => 'y')).toBe(true); // a throw does not jam the lock
  });

  it('refuses a file it cannot read rather than replacing it', async () => {
    await writeFile(file, 'secret');
    await chmod(file, 0o000);
    await expect(editFileGuarded(file, () => 'gone')).rejects.toThrow();
    await chmod(file, 0o600);
    expect(await readFile(file, 'utf8')).toBe('secret');
  });
});
