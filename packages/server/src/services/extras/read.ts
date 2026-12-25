// Bounded, read-only access to other programs' config. Nothing here throws: a
// file that is missing is simply not there, and one that can't be used becomes
// a line in `problems`, in words that never quote what is in it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { isTable, parseToml, TomlRaw, type TomlValue } from '../mcpServers/toml.js';

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
export const own = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** TOML as plain values: numbers as numbers, dates as text. */
const plain = (v: TomlValue): unknown => {
  if (v instanceof TomlRaw) { const n = Number(v.raw.replace(/_/g, '')); return Number.isNaN(n) ? v.raw : n; }
  return Array.isArray(v) ? v.map(plain) : isTable(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;
};
export const readToml = (text: string): Obj => plain(parseToml(text).value) as Obj;

const MAX_FILE = 4 * 1024 * 1024;
const MAX_ENTRIES = 1000;
export type Entry = { name: string; path: string; dir: boolean };

export class Reader {
  readonly problems = new Set<string>();
  constructor(readonly home: string) {}

  /** A path the way a person writes it. */
  show(file: string): string {
    return file === this.home || file.startsWith(this.home + path.sep) ? `~${file.slice(this.home.length)}` : file;
  }

  private async text(file: string): Promise<string | undefined> {
    try {
      // Checked first: opening a pipe would wait forever.
      const st = await fs.stat(file);
      if (!st.isFile()) return undefined;
      if (st.size > MAX_FILE) { this.problems.add(`${this.show(file)} is too big to read.`); return undefined; }
      return (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') this.problems.add(`Couldn't open ${this.show(file)}${code === 'EACCES' || code === 'EPERM' ? ": Strado isn't allowed to read it" : ''}.`);
      return undefined;
    }
  }

  private async parsed(file: string, kind: string, parse: (text: string) => unknown): Promise<Obj | undefined> {
    const text = await this.text(file);
    if (!text?.trim()) return undefined;
    try {
      const value = parse(text);
      if (isObj(value)) return value;
    } catch { /* said below */ }
    this.problems.add(`${this.show(file)} isn't valid ${kind}, so what's in it isn't shown.`);
    return undefined;
  }

  json(file: string): Promise<Obj | undefined> { return this.parsed(file, 'JSON', JSON.parse); }
  toml(file: string): Promise<Obj | undefined> { return this.parsed(file, 'TOML', readToml); }
  jsonc(file: string): Promise<Obj | undefined> {
    return this.parsed(file, 'JSON', (text) => {
      const errors: ParseError[] = [];
      const value: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
      if (errors.length) throw new Error('not valid');
      return value;
    });
  }

  /** What is in a folder, links followed, sorted. Hidden entries are left out. */
  async dir(dir: string): Promise<Entry[]> {
    let names: string[];
    try {
      names = (await fs.readdir(dir)).filter((n) => !n.startsWith('.')).sort();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') this.problems.add(`Couldn't open the folder ${this.show(dir)}.`);
      return [];
    }
    if (names.length > MAX_ENTRIES) this.problems.add(`${this.show(dir)} has too many files to show them all.`);
    const out: Entry[] = [];
    for (const name of names.slice(0, MAX_ENTRIES)) {
      const full = path.join(dir, name);
      const st = await fs.stat(full).catch(() => null);
      if (st && (st.isFile() || st.isDirectory())) out.push({ name, path: full, dir: st.isDirectory() });
    }
    return out;
  }

  async isFile(file: string): Promise<boolean> { return (await fs.stat(file).catch(() => null))?.isFile() ?? false; }
  async isDir(dir: string): Promise<boolean> { return (await fs.stat(dir).catch(() => null))?.isDirectory() ?? false; }

  /** A path a plugin declares, or nothing when it points outside the plugin. */
  async inside(root: string, rel: string): Promise<string | undefined> {
    const under = (base: string, p: string) => p === base || p.startsWith(base + path.sep);
    const full = path.resolve(root, rel);
    if (!under(path.resolve(root), full)) return undefined;
    const [realRoot, real] = await Promise.all([fs.realpath(root).catch(() => root), fs.realpath(full).catch(() => undefined)]);
    return real && under(realRoot, real) ? full : undefined;
  }
}

/** The checkout a linked worktree belongs to (itself for any other folder), read from its `.git` file. */
export async function mainCheckout(worktree: string): Promise<string> {
  const file = path.join(worktree, '.git');
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile() || st.size > 4096) return worktree;
  const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(await fs.readFile(file, 'utf8').catch(() => ''))?.[1];
  return (gitdir && /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(path.resolve(worktree, gitdir))?.[1]) || worktree;
}
