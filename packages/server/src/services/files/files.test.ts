import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../../shell.js';
import crypto from 'node:crypto';
import { createFile, fileLocksHeld, languageFor, listFiles, parseBlame, parseMarks, readBlame, readFile, readMarks, readTree, safeRel, writeFile } from './files.js';
import { FILES_LIMITS } from './types.js';

let tmp: string;
let repo: string;

const git = (...args: string[]) => exec('git', args, { cwd: repo });
const write = async (rel: string, text: string | Buffer) => {
  await fs.mkdir(path.dirname(path.join(repo, rel)), { recursive: true });
  await fs.writeFile(path.join(repo, rel), text);
};

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'files-')));
  repo = path.join(tmp, 'repo');
  await fs.mkdir(repo);
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.email', 'x@y.z');
  await git('config', 'user.name', 'x');
  await write('a.txt', 'one\ntwo\nthree\n');
  await write('src/app.ts', 'export const a = 1;\n');
  await write('src/deep/x.ts', 'x\n');
  await write('docs/readme.md', '# hi\n');
  await write('.gitignore', 'dist/\n*.log\n');
  await git('add', '.');
  await git('commit', '-q', '-m', 'init');
});

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('safeRel', () => {
  it.each(['', 'a.txt', 'src/app.ts', 'src/', './src'])('accepts %j', (p) => {
    expect(() => safeRel(p)).not.toThrow();
  });
  it('normalizes', () => {
    expect(safeRel('src/')).toBe('src');
    expect(safeRel('./src')).toBe('src');
    expect(safeRel('')).toBe('');
  });
  it.each(['..', '../x', 'src/../../x', 'a/..', '/etc/passwd', 'src\\app.ts', 'a\0b', '.git', '.git/config', 'sub/.git/HEAD', 'C:/x', '//x'])(
    'rejects %j with 400',
    (p) => {
      expect(() => safeRel(p)).toThrow(expect.objectContaining({ httpStatus: 400 }));
    },
  );
});

describe('readTree', () => {
  it('a rename that is not staged (git add -N) does not hang the listing', async () => {
    await fs.rename(path.join(repo, 'src/app.ts'), path.join(repo, 'src/main.ts'));
    await git('add', '-N', 'src/main.ts');
    expect((await git('status', '--porcelain=v1', '-z')).stdout).toBe(' R src/main.ts\0src/app.ts\0');
    const { entries } = await readTree(repo, 'src', false);
    expect(entries.find((e) => e.name === 'main.ts')).toMatchObject({ change: 'R' });
    expect((await readTree(repo, '', false)).entries.filter((e) => e.change).map((e) => e.name)).toEqual(['src']);
  });

  it('lists one level, dirs first then names, hiding .git and ignored', async () => {
    await write('dist/out.js', 'x');
    await write('err.log', 'x');
    await write('B.txt', 'b');
    const page = await readTree(repo, '', false);
    expect(page.dir).toBe('');
    expect(page.truncated).toBe(false);
    expect(page.entries.map((e) => `${e.kind}:${e.path}`)).toEqual([
      'dir:docs', 'dir:src', 'file:.gitignore', 'file:a.txt', 'file:B.txt',
    ]);
    const a = page.entries.find((e) => e.name === 'a.txt')!;
    expect(a).toEqual({ name: 'a.txt', path: 'a.txt', kind: 'file', size: 14 });
  });

  it('includes ignored entries, marked, when asked', async () => {
    await write('dist/out.js', 'x');
    await write('err.log', 'x');
    const page = await readTree(repo, '', true);
    expect(page.entries.find((e) => e.name === 'dist')).toMatchObject({ kind: 'dir', ignored: true });
    expect(page.entries.find((e) => e.name === 'err.log')).toMatchObject({ kind: 'file', ignored: true });
    expect(page.entries.find((e) => e.name === 'src')!.ignored).toBeUndefined();
    expect(page.entries.some((e) => e.name === '.git')).toBe(false);
  });

  it('a name that looks like pathspec magic is listed and checked like any other', async () => {
    await write(':(glob)x.log', 'x');
    await write(':keep.txt', 'x');
    const page = await readTree(repo, '', true);
    expect(page.entries.find((e) => e.name === ':(glob)x.log')).toMatchObject({ ignored: true });
    expect(page.entries.find((e) => e.name === ':keep.txt')).toMatchObject({ change: '?' });
  });

  it('lists a subfolder with paths relative to the root', async () => {
    const page = await readTree(repo, 'src', false);
    expect(page.entries.map((e) => e.path)).toEqual(['src/deep', 'src/app.ts']);
  });

  it('badges files and the folders above them', async () => {
    await write('src/deep/x.ts', 'changed\n');
    await write('docs/new.md', 'new\n');
    await write('fresh/one.txt', '1');
    await git('rm', '-q', 'a.txt');
    const root = await readTree(repo, '', false);
    const change = (n: string) => root.entries.find((e) => e.name === n)?.change;
    expect(change('src')).toBe('M');
    expect(change('docs')).toBe('?');
    expect(change('fresh')).toBe('?');
    expect(change('.gitignore')).toBeUndefined();
    const src = await readTree(repo, 'src', false);
    expect(src.entries.find((e) => e.name === 'deep')!.change).toBe('M');
    expect(src.entries.find((e) => e.name === 'app.ts')!.change).toBeUndefined();
    const fresh = await readTree(repo, 'fresh', false);
    expect(fresh.entries[0]).toMatchObject({ name: 'one.txt', change: '?' });
  });

  it('caps a huge folder', async () => {
    await fs.mkdir(path.join(repo, 'big'));
    await Promise.all(
      Array.from({ length: FILES_LIMITS.treeEntries + 5 }, (_, i) => fs.writeFile(path.join(repo, 'big', `f${i}`), '')),
    );
    const page = await readTree(repo, 'big', false);
    expect(page.entries).toHaveLength(FILES_LIMITS.treeEntries);
    expect(page.truncated).toBe(true);
  });

  it('a root name starting with ".." is an ordinary name', async () => {
    await write('..env', 'x=1\n');
    expect((await readTree(repo, '', false)).entries.some((e) => e.name === '..env')).toBe(true);
    expect((await readFile(repo, '..env')).text).toBe('x=1\n');
  });

  it('a symlink out of the worktree is listed without its target\'s kind or size', async () => {
    await fs.mkdir(path.join(tmp, 'outside'));
    await fs.writeFile(path.join(tmp, 'big'), 'x'.repeat(50));
    await fs.symlink(path.join(tmp, 'outside'), path.join(repo, 'outdir'));
    await fs.symlink(path.join(tmp, 'big'), path.join(repo, 'outfile'));
    const page = await readTree(repo, '', false);
    // '?' is the link itself being untracked, which is ours to show.
    expect(page.entries.find((e) => e.name === 'outdir')).toEqual({ name: 'outdir', path: 'outdir', kind: 'file', change: '?' });
    expect(page.entries.find((e) => e.name === 'outfile')).toEqual({ name: 'outfile', path: 'outfile', kind: 'file', change: '?' });
  });

  it('badges a subfolder from a status scoped to it', async () => {
    await write('src/deep/x.ts', 'changed\n');
    await write('docs/new.md', 'n');
    const src = await readTree(repo, 'src', false);
    expect(src.entries.find((e) => e.name === 'deep')!.change).toBe('M');
    expect(src.entries.find((e) => e.name === 'app.ts')!.change).toBeUndefined();
  });

  it('refuses a symlinked folder that leaves the worktree', async () => {
    await fs.mkdir(path.join(tmp, 'outside'));
    await fs.symlink(path.join(tmp, 'outside'), path.join(repo, 'out'));
    await expect(readTree(repo, 'out', false)).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('a missing folder is 404, a file is 400', async () => {
    await expect(readTree(repo, 'nope', false)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(readTree(repo, 'a.txt', false)).rejects.toMatchObject({ httpStatus: 400 });
  });

  it('works outside git, with no badges', async () => {
    const plain = path.join(tmp, 'plain');
    await fs.mkdir(path.join(plain, 'd'), { recursive: true });
    await fs.writeFile(path.join(plain, 'f.txt'), 'x');
    const page = await readTree(plain, '', false);
    expect(page.entries).toEqual([
      { name: 'd', path: 'd', kind: 'dir' },
      { name: 'f.txt', path: 'f.txt', kind: 'file', size: 1 },
    ]);
  });
});

describe('listFiles', () => {
  it('lists tracked and untracked files, not ignored ones', async () => {
    await write('new.txt', 'n');
    await write('dist/out.js', 'x');
    const list = await listFiles(repo);
    expect(list.truncated).toBe(false);
    expect(list.files.sort()).toEqual(['.gitignore', 'a.txt', 'docs/readme.md', 'new.txt', 'src/app.ts', 'src/deep/x.ts']);
  });

  it('caps the list', async () => {
    await write('new.txt', 'n');
    const list = await listFiles(repo, 3);
    expect(list.files).toHaveLength(3);
    expect(list.truncated).toBe(true);
  });
});

describe('readFile', () => {
  it('reads text with a language hint and its change', async () => {
    await write('src/app.ts', 'export const a = 2;\n');
    expect(await readFile(repo, 'src/app.ts')).toEqual({
      path: 'src/app.ts',
      size: 20,
      binary: false,
      tooLarge: false,
      text: 'export const a = 2;\n',
      language: 'typescript',
      change: 'M',
      version: crypto.createHash('sha256').update('export const a = 2;\n').digest('hex'),
    });
  });

  it('flags binary and sends no text', async () => {
    await write('img.bin', Buffer.from([0x89, 0x50, 0x00, 0x01]));
    const f = await readFile(repo, 'img.bin');
    expect(f).toMatchObject({ binary: true, tooLarge: false, size: 4, change: '?' });
    expect(f.text).toBeUndefined();
  });

  it('flags a file over the cap and sends no text', async () => {
    await write('huge.txt', Buffer.alloc(FILES_LIMITS.readBytes + 1, 'a'));
    const f = await readFile(repo, 'huge.txt');
    expect(f).toMatchObject({ tooLarge: true, binary: false });
    expect(f.text).toBeUndefined();
  });

  it('refuses a symlink that escapes the worktree', async () => {
    await fs.writeFile(path.join(tmp, 'secret'), 's');
    await fs.symlink(path.join(tmp, 'secret'), path.join(repo, 'link'));
    await expect(readFile(repo, 'link')).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('refuses a symlink into .git', async () => {
    await fs.symlink(path.join(repo, '.git', 'config'), path.join(repo, 'cfg'));
    await expect(readFile(repo, 'cfg')).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('follows a symlink that stays inside', async () => {
    await fs.symlink('a.txt', path.join(repo, 'alias'));
    expect((await readFile(repo, 'alias')).text).toBe('one\ntwo\nthree\n');
  });

  it('a missing file is 404, a folder is 400, a bad path is 400', async () => {
    await expect(readFile(repo, 'nope.txt')).rejects.toMatchObject({ httpStatus: 404 });
    await expect(readFile(repo, 'src')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(readFile(repo, '../x')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(readFile(repo, '')).rejects.toMatchObject({ httpStatus: 400 });
  });
});

describe('writeFile', () => {
  const sha = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');
  const v = async (rel: string) => (await readFile(repo, rel)).version!;

  it('binary and too-large reads carry no version', async () => {
    await write('img.bin', Buffer.from([1, 0, 2]));
    expect((await readFile(repo, 'img.bin')).version).toBeUndefined();
  });

  it('replaces the text; the version is the new bytes\' sha-256', async () => {
    const r = await writeFile(repo, 'src/app.ts', 'export const a = 3;\n', await v('src/app.ts'));
    expect(r).toEqual({ ok: true, result: { path: 'src/app.ts', version: sha('export const a = 3;\n'), size: 20 }, real: path.join(repo, 'src', 'app.ts') });
    expect(await fs.readFile(path.join(repo, 'src/app.ts'), 'utf8')).toBe('export const a = 3;\n');
    expect(await v('src/app.ts')).toBe(sha('export const a = 3;\n'));
    expect((await fs.readdir(path.join(repo, 'src'))).sort()).toEqual(['app.ts', 'deep']); // no temp file left
  });

  it('a stale baseVersion is a conflict carrying the current version; force overwrites', async () => {
    const before = await v('a.txt');
    await write('a.txt', 'changed elsewhere\n');
    expect(await writeFile(repo, 'a.txt', 'mine\n', before)).toEqual({ ok: false, conflict: { error: 'conflict', path: 'a.txt', version: sha('changed elsewhere\n') } });
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('changed elsewhere\n');
    const forced = await writeFile(repo, 'a.txt', 'mine\n', before, true);
    expect(forced.ok).toBe(true);
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('mine\n');
  });

  it("keeps the file's mode", async () => {
    await write('run.sh', '#!/bin/sh\necho hi\n');
    await fs.chmod(path.join(repo, 'run.sh'), 0o750);
    await writeFile(repo, 'run.sh', '#!/bin/sh\necho bye\n', await v('run.sh'));
    expect((await fs.stat(path.join(repo, 'run.sh'))).mode & 0o7777).toBe(0o750);
  });

  it('writes through a symlink that stays inside, and keeps the link', async () => {
    await fs.symlink('a.txt', path.join(repo, 'alias'));
    await writeFile(repo, 'alias', 'via link\n', await v('alias'));
    expect((await fs.lstat(path.join(repo, 'alias'))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('via link\n');
  });

  it('refuses: missing, a folder, .git, .., absolute, a symlink out, binary, too large, read-only', async () => {
    const any = sha('');
    await expect(writeFile(repo, 'nope.txt', 'x', any)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(writeFile(repo, 'src', 'x', any)).rejects.toMatchObject({ httpStatus: 400, message: 'not a file' });
    await expect(writeFile(repo, '.git/config', 'x', any)).rejects.toMatchObject({ httpStatus: 400 });
    await expect(writeFile(repo, '../secret.txt', 'x', any)).rejects.toMatchObject({ httpStatus: 400 });
    await expect(writeFile(repo, path.join(repo, 'a.txt'), 'x', any)).rejects.toMatchObject({ httpStatus: 400 });
    await expect(writeFile(repo, '', 'x', any)).rejects.toMatchObject({ httpStatus: 400 });
    await fs.writeFile(path.join(tmp, 'outside.txt'), 'outside\n');
    await fs.symlink(path.join(tmp, 'outside.txt'), path.join(repo, 'out'));
    await expect(writeFile(repo, 'out', 'x', sha('outside\n'))).rejects.toMatchObject({ httpStatus: 403 });
    expect(await fs.readFile(path.join(tmp, 'outside.txt'), 'utf8')).toBe('outside\n');
    await write('img.bin', Buffer.from([1, 0, 2]));
    await expect(writeFile(repo, 'img.bin', 'x', sha(Buffer.from([1, 0, 2])))).rejects.toMatchObject({ httpStatus: 400, message: 'binary file' });
    await expect(writeFile(repo, 'a.txt', 'nul\0inside', await v('a.txt'))).rejects.toMatchObject({ httpStatus: 400, message: 'binary text' });
    await expect(writeFile(repo, 'a.txt', 'x'.repeat(FILES_LIMITS.readBytes + 1), await v('a.txt'))).rejects.toMatchObject({ httpStatus: 400, message: 'text too large' });
    await write('huge.txt', 'x'.repeat(FILES_LIMITS.readBytes + 1));
    await expect(writeFile(repo, 'huge.txt', 'small', any)).rejects.toMatchObject({ httpStatus: 400, message: 'file too large' });
    await fs.chmod(path.join(repo, 'a.txt'), 0o444);
    await expect(writeFile(repo, 'a.txt', 'x', await v('a.txt'))).rejects.toMatchObject({ httpStatus: 400, message: 'file is read-only' });
  });

  it('a file that is not valid UTF-8: read says so (text still sent, lossy); write refuses it even with force', async () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]); // "café\n" in Latin-1
    await write('latin1.txt', latin1);
    const r = await readFile(repo, 'latin1.txt');
    expect(r.notUtf8).toBe(true);
    expect(r.version).toBe(sha(latin1));
    await expect(writeFile(repo, 'latin1.txt', 'café\n', r.version!)).rejects.toMatchObject({ httpStatus: 400, message: 'file is not utf-8' });
    await expect(writeFile(repo, 'latin1.txt', 'café\n', r.version!, true)).rejects.toMatchObject({ httpStatus: 400, message: 'file is not utf-8' });
    expect(await fs.readFile(path.join(repo, 'latin1.txt'))).toEqual(latin1);
    // Valid UTF-8 (with a BOM and multibyte text) is not flagged.
    await write('ok.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('naïve ✓\n')]));
    expect((await readFile(repo, 'ok.txt')).notUtf8).toBeUndefined();
  });

  it('two writes from the same version at once: one lands, the other is a conflict', async () => {
    const base = await v('a.txt');
    const results = await Promise.all([writeFile(repo, 'a.txt', 'first\n', base), writeFile(repo, 'a.txt', 'second\n', base)]);
    const won = results.filter((r) => r.ok);
    const lost = results.filter((r) => !r.ok);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const winner = results[0]!.ok ? 'first\n' : 'second\n';
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe(winner);
    expect(lost[0]).toEqual({ ok: false, conflict: { error: 'conflict', path: 'a.txt', version: sha(winner) } });
    // Through a symlink too: the lock is on the real file.
    await fs.symlink('a.txt', path.join(repo, 'alias'));
    const now = await v('a.txt');
    const both = await Promise.all([writeFile(repo, 'alias', 'x\n', now), writeFile(repo, 'a.txt', 'y\n', now)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    // Idle: no lock is left behind, also after a refused write.
    await expect(writeFile(repo, 'img-missing.txt', 'x', now)).rejects.toMatchObject({ httpStatus: 404 });
    await Promise.all([writeFile(repo, 'src', 'x', now).catch(() => undefined), writeFile(repo, 'src', 'x', now).catch(() => undefined)]);
    expect(fileLocksHeld()).toBe(0);
  });

  it('atomic: a failed write leaves the old file whole and no temp file', async () => {
    const before = await v('src/app.ts');
    await fs.chmod(path.join(repo, 'src'), 0o555); // no new file can be made here
    try {
      await expect(writeFile(repo, 'src/app.ts', 'new text\n', before)).rejects.toMatchObject({ httpStatus: 400, message: 'could not write the file' });
    } finally {
      await fs.chmod(path.join(repo, 'src'), 0o755);
    }
    expect(await fs.readFile(path.join(repo, 'src/app.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect((await fs.readdir(path.join(repo, 'src'))).sort()).toEqual(['app.ts', 'deep']);
  });
});

describe('languageFor', () => {
  it.each([
    ['a.ts', 'typescript'], ['a.tsx', 'tsx'], ['a.js', 'javascript'], ['a.mjs', 'javascript'], ['a.jsx', 'jsx'],
    ['a.json', 'json'], ['a.md', 'markdown'], ['a.py', 'python'], ['a.go', 'go'], ['a.rs', 'rust'],
    ['a.css', 'css'], ['a.html', 'html'], ['a.yml', 'yaml'], ['a.sh', 'shell'], ['Dockerfile', 'dockerfile'],
    ['x/Dockerfile.dev', 'dockerfile'], ['a.toml', 'toml'], ['a.sql', 'sql'], ['a.unknown', null], ['README', null],
  ])('%s → %s', (p, lang) => {
    expect(languageFor(p)).toBe(lang);
  });
});

describe('parseMarks', () => {
  it('reads -U0 hunks into added, modified and deletions', () => {
    const diff = [
      'diff --git a/f b/f',
      '--- a/f',
      '+++ b/f',
      '@@ -0,0 +1,2 @@',
      '+a',
      '+b',
      '@@ -5 +7 @@',
      '-x',
      '+y',
      '@@ -9,2 +10,0 @@',
      '-p',
      '-q',
      '@@ -20,3 +20,1 @@',
      '-r',
      '-s',
      '-t',
      '+u',
    ].join('\n');
    expect(parseMarks('f', diff)).toEqual({
      path: 'f',
      added: [[1, 2]],
      modified: [[7, 7], [20, 20]],
      deletedAfter: [10],
    });
  });
});

describe('readMarks', () => {
  it('marks a working-copy edit against HEAD, staged or not', async () => {
    await write('a.txt', 'one\nTWO\nthree\nfour\n');
    await git('add', 'a.txt');
    await write('a.txt', 'zero\none\nTWO\nthree\nfour\n');
    expect(await readMarks(repo, 'a.txt')).toEqual({
      path: 'a.txt',
      added: [[1, 1], [5, 5]],
      modified: [[3, 3]],
      deletedAfter: [],
    });
  });

  it('an untracked file is all added', async () => {
    await write('new.txt', 'a\nb\nc');
    expect(await readMarks(repo, 'new.txt')).toEqual({ path: 'new.txt', added: [[1, 3]], modified: [], deletedAfter: [] });
  });

  it('a clean file has no marks; a deleted one has none either', async () => {
    expect(await readMarks(repo, 'a.txt')).toEqual({ path: 'a.txt', added: [], modified: [], deletedAfter: [] });
    await fs.rm(path.join(repo, 'a.txt'));
    expect(await readMarks(repo, 'a.txt')).toEqual({ path: 'a.txt', added: [], modified: [], deletedAfter: [] });
  });

  it('treats pathspec magic as a literal name', async () => {
    await write(':(glob)*', 'a\n');
    expect((await readMarks(repo, ':(glob)*')).added).toEqual([[1, 1]]);
  });

  it('refuses bad paths', async () => {
    await expect(readMarks(repo, '../x')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(readMarks(repo, '.git/config')).rejects.toMatchObject({ httpStatus: 400 });
  });
});

describe('readBlame', () => {
  const H1 = 'a'.repeat(40);
  const H2 = 'b'.repeat(40);
  const ZERO = '0'.repeat(40);
  const header = (h: string, author: string, mail: string, time: number, summary: string) =>
    `author ${author}\nauthor-mail <${mail}>\nauthor-time ${time}\nauthor-tz +0000\ncommitter x\ncommitter-mail <x>\ncommitter-time ${time}\ncommitter-tz +0000\nsummary ${summary}\n`;

  it('parseBlame maps final lines to commits; the zero hash is uncommitted', () => {
    const porcelain = [
      `${H1} 1 1 2\n${header(H1, 'Ann', 'ann@x', 100, 'first')}boundary\nfilename a.txt\n\tone\n`,
      `${H1} 2 2\n\ttwo\n`,
      `${ZERO} 3 3 1\n${header(ZERO, 'Not Committed Yet', 'not.committed.yet', 200, 'Version of a.txt from a.txt')}filename a.txt\n\tthree\n`,
      `${H2} 3 4 1\n${header(H2, 'Zoë', 'zoe@x', 300, 'second')}previous ${H1} a.txt\nfilename a.txt\n\tfour\n`,
    ].join('');
    const b = parseBlame('a.txt', porcelain);
    expect(b.path).toBe('a.txt');
    expect(b.lines).toEqual([H1, H1, null, H2]);
    expect(Object.keys(b.commits).sort()).toEqual([H1, H2]);
    expect(b.commits[H1]).toMatchObject({ hash: H1, author: 'Ann', authorMail: 'ann@x', time: 100, summary: 'first', message: 'first' });
    expect(b.commits[H2]!.author).toBe('Zoë');
  });

  it('blames a committed file to HEAD with the full message, and knows it is you', async () => {
    await write('m.txt', 'l1\nl2\nl3\n');
    await git('add', 'm.txt');
    await git('commit', '-q', '-m', 'subj', '-m', 'body line');
    const head = (await git('rev-parse', 'HEAD')).stdout.trim();
    const b = await readBlame(repo, 'm.txt');
    expect(b.lines).toEqual([head, head, head]);
    expect(b.commits[head]!.message).toBe('subj\n\nbody line');
    expect(b.commits[head]!.summary).toBe('subj');
    expect(b.commits[head]!.you).toBe(true);
  });

  it('an edited working-copy line is uncommitted', async () => {
    await write('a.txt', 'one\nTWO\nthree\n');
    const head = (await git('rev-parse', 'HEAD')).stdout.trim();
    const b = await readBlame(repo, 'a.txt');
    expect(b.lines).toEqual([head, null, head]);
  });

  it('round-trips a unicode author', async () => {
    await write('u.txt', 'u\n');
    await git('add', 'u.txt');
    await git('-c', 'user.name=Zoë', '-c', 'user.email=zoe@x', 'commit', '-q', '-m', 'ü');
    const b = await readBlame(repo, 'u.txt');
    const c = b.commits[b.lines[0]!]!;
    expect(c.author).toBe('Zoë');
    expect(c.summary).toBe('ü');
    expect(c.you).toBe(false);
  });

  it('is empty for an untracked file, a file outside git, and a file over the read limit', async () => {
    const empty = (p: string) => ({ path: p, lines: [], commits: {} });
    await write('new.txt', 'n\n');
    expect(await readBlame(repo, 'new.txt')).toEqual(empty('new.txt'));
    const plain = path.join(tmp, 'plain');
    await fs.mkdir(plain);
    await fs.writeFile(path.join(plain, 'f.txt'), 'f\n');
    expect(await readBlame(plain, 'f.txt')).toEqual(empty('f.txt'));
    await write('big.txt', 'x'.repeat(FILES_LIMITS.readBytes + 1));
    await git('add', 'big.txt');
    await git('commit', '-q', '-m', 'big');
    expect(await readBlame(repo, 'big.txt')).toEqual(empty('big.txt'));
  });
});

describe('createFile', () => {
  const sha = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');

  it('creates a new empty file; the result carries its version, and read sees it untracked', async () => {
    const r = await createFile(repo, 'notes.md');
    expect(r).toEqual({ path: 'notes.md', version: sha(''), size: 0 });
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf8')).toBe('');
    const read = await readFile(repo, 'notes.md');
    expect(read).toMatchObject({ path: 'notes.md', text: '', version: sha(''), change: '?', language: 'markdown' });
  });

  it('creates missing folders on the way, and writes the starting text', async () => {
    const r = await createFile(repo, 'src/new/deeper/x.ts', 'export {};\n');
    expect(r).toEqual({ path: 'src/new/deeper/x.ts', version: sha('export {};\n'), size: 11 });
    expect(await fs.readFile(path.join(repo, 'src/new/deeper/x.ts'), 'utf8')).toBe('export {};\n');
    expect((await readTree(repo, 'src', false)).entries.map((e) => e.path)).toContain('src/new');
  });

  it('normalizes the path it reports', async () => {
    expect((await createFile(repo, './docs//b.md')).path).toBe('docs/b.md');
  });

  it('refuses anything already there (409): a file, a folder, a dangling symlink', async () => {
    await expect(createFile(repo, 'a.txt', 'x')).rejects.toMatchObject({ httpStatus: 409, code: 'CONFLICT' });
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
    await expect(createFile(repo, 'src')).rejects.toMatchObject({ httpStatus: 409 });
    await fs.symlink(path.join(tmp, 'nowhere'), path.join(repo, 'dangling'));
    await expect(createFile(repo, 'dangling')).rejects.toMatchObject({ httpStatus: 409 });
    await expect(fs.stat(path.join(tmp, 'nowhere'))).rejects.toThrow();
  });

  it('refuses: empty, .., absolute, .git, a file in the way, a symlinked folder out, binary or too-large text', async () => {
    await expect(createFile(repo, '')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(createFile(repo, '../escape.txt')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(createFile(repo, path.join(tmp, 'abs.txt'))).rejects.toMatchObject({ httpStatus: 400 });
    await expect(createFile(repo, '.git/hooks/pre-commit')).rejects.toMatchObject({ httpStatus: 400 });
    await expect(createFile(repo, 'a.txt/inner.txt')).rejects.toMatchObject({ httpStatus: 400, message: 'not a folder' });
    await fs.mkdir(path.join(tmp, 'outside'));
    await fs.symlink(path.join(tmp, 'outside'), path.join(repo, 'out'));
    await expect(createFile(repo, 'out/x.txt')).rejects.toMatchObject({ httpStatus: 403 });
    await expect(createFile(repo, 'out/deep/x.txt')).rejects.toMatchObject({ httpStatus: 403 });
    expect(await fs.readdir(path.join(tmp, 'outside'))).toEqual([]);
    // A link to .git inside the worktree is .git too.
    await fs.symlink('.git', path.join(repo, 'g'));
    await expect(createFile(repo, 'g/evil')).rejects.toMatchObject({ httpStatus: 403 });
    await expect(createFile(repo, 'bin.txt', 'nul\0inside')).rejects.toMatchObject({ httpStatus: 400, message: 'binary text' });
    await expect(createFile(repo, 'big.txt', 'x'.repeat(FILES_LIMITS.readBytes + 1))).rejects.toMatchObject({ httpStatus: 400, message: 'text too large' });
    for (const f of ['escape.txt', 'abs.txt', 'bin.txt', 'big.txt']) await expect(fs.stat(path.join(repo, f))).rejects.toThrow();
    await expect(fs.stat(path.join(tmp, 'escape.txt'))).rejects.toThrow();
  });

  it('a folder through a symlink that stays inside is fine', async () => {
    await fs.symlink('src', path.join(repo, 'srclink'));
    expect((await createFile(repo, 'srclink/via.ts')).path).toBe('srclink/via.ts');
    expect(await fs.readFile(path.join(repo, 'src/via.ts'), 'utf8')).toBe('');
  });

  it('two creates of the same path at once: one lands, the other is a conflict', async () => {
    const results = await Promise.allSettled([createFile(repo, 'race.txt', 'first'), createFile(repo, 'race.txt', 'second')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { httpStatus: 409 } });
  });
});
