// Just enough TOML to change one value in ~/.codex/config.toml and leave every
// other byte alone. No TOML library is a dependency here, and the usual ones
// drop comments when they write. The parser reads all of TOML 1.0 (and 1.1's
// multi-line inline tables, which Codex accepts) and remembers where each
// statement is; anything it doesn't understand is an error, so nothing is written.

/** Never quotes the file: it holds credentials. */
export class TomlError extends Error {
  constructor(public line: number, what: string) { super(`line ${line}: ${what}`); }
}
/** A number or date, kept as written. */
export class TomlRaw { constructor(public raw: string) {} }
export type TomlValue = string | boolean | TomlRaw | TomlValue[] | TomlTable;
export type TomlTable = { [key: string]: TomlValue };

type Statement = {
  kind: 'table' | 'list' | 'kv';
  path: string[];
  /** The `[table]` it is under. */
  header: Statement | null;
  /** Whole lines, the line break included. */
  start: number; end: number;
  /** The value alone, for a kv. */
  from: number; to: number;
};
export type TomlDoc = { value: TomlTable; statements: Statement[] };

export const isTable = (v: unknown): v is TomlTable => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof TomlRaw);

const DATE = /^\d{4}-\d\d-\d\d([Tt ]\d\d:\d\d(:\d\d(\.\d+)?)?([Zz]|[+-]\d\d:\d\d)?)?$|^\d\d:\d\d(:\d\d(\.\d+)?)?$/;
const NUMBER = /^[+-]?(0|[1-9](_?\d)*)(\.\d(_?\d)*)?([eE][+-]?\d(_?\d)*)?$|^0x[0-9a-fA-F](_?[0-9a-fA-F])*$|^0o[0-7](_?[0-7])*$|^0b[01](_?[01])*$|^[+-]?(inf|nan)$/;
const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };

export function parseToml(text: string): TomlDoc {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail: (what: string, at?: number) => never = (what, at = i) => { throw new TomlError(text.slice(0, at).split('\n').length, what); };
  const spaces = () => { while (text[i] === ' ' || text[i] === '\t') i++; };
  const atBreak = () => text[i] === '\n' || (text[i] === '\r' && text[i + 1] === '\n');
  const comment = () => { if (text[i] === '#') while (i < text.length && !atBreak()) i++; };
  /** Blank space across lines, as inside an array. */
  const gap = () => { for (;;) { spaces(); comment(); if (!atBreak()) return; i += text[i] === '\r' ? 2 : 1; } };
  const endLine = () => { spaces(); comment(); if (i < text.length && !atBreak()) fail('unexpected text after a value'); if (i < text.length) i += text[i] === '\r' ? 2 : 1; };

  const escape = (): string => {
    const c = text[i++] ?? '';
    const size = c === 'u' ? 4 : c === 'U' ? 8 : c === 'x' ? 2 : 0;
    if (!size) return ESCAPES[c] ?? fail('unknown escape in a string');
    const hex = text.slice(i, i + size);
    const code = /^[0-9a-fA-F]+$/.test(hex) && hex.length === size ? parseInt(hex, 16) : -1;
    if (code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) fail('bad character code in a string');
    i += size;
    return String.fromCodePoint(code);
  };
  const string = (multi: boolean): string => {
    const q = text[i]!;
    const start = i;
    if (multi && text.startsWith(q.repeat(3), i)) {
      i += 3;
      if (atBreak()) i += text[i] === '\r' ? 2 : 1;
      let out = '';
      for (;;) {
        if (i >= text.length) fail('a string is never closed', start);
        if (text.startsWith(q.repeat(3), i)) {
          i += 3;
          // Up to two quotes may sit right before the closing three.
          for (let n = 0; n < 2 && text[i] === q; n++) { out += q; i++; }
          return out;
        }
        if (q === '"' && text[i] === '\\') {
          i++;
          const at = i;
          spaces();
          if (atBreak()) { while (/\s/.test(text[i] ?? '')) i++; continue; }
          i = at;
          out += escape();
        } else out += text[i++];
      }
    }
    i++;
    let out = '';
    for (;;) {
      if (i >= text.length || atBreak()) fail('a string is never closed', start);
      const c = text[i++]!;
      if (c === q) return out;
      out += c === '\\' && q === '"' ? escape() : c;
    }
  };
  const keyPath = (): string[] => {
    const path: string[] = [];
    for (;;) {
      spaces();
      if (text[i] === '"' || text[i] === "'") path.push(string(false));
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 512));
        if (!m) return fail('expected a name');
        path.push(m[0]); i += m[0].length;
      }
      if (path[path.length - 1] === '__proto__') fail('unsupported name');
      spaces();
      if (text[i] !== '.') return path;
      i++;
    }
  };

  // How each table came to be, which decides who may still add to it.
  const made = new WeakMap<object, 'header' | 'dotted' | 'implied' | 'inline' | 'list'>();
  const table = (how: 'header' | 'dotted' | 'implied' | 'inline'): TomlTable => { const t: TomlTable = {}; made.set(t, how); return t; };
  const assign = (into: TomlTable, path: string[], value: TomlValue) => {
    let t = into;
    for (const k of path.slice(0, -1)) {
      const next = Object.hasOwn(t, k) ? t[k] : (t[k] = table('dotted'));
      if (!isTable(next) || made.get(next) !== 'dotted') return fail('a name is set twice');
      t = next;
    }
    const last = path[path.length - 1]!;
    if (Object.hasOwn(t, last)) fail('a name is set twice');
    t[last] = value;
  };
  const value = (depth = 0): TomlValue => {
    if (depth > 64) fail('nested too deeply');
    const c = text[i];
    if (c === '"' || c === "'") return string(true);
    if (c === '[') {
      i++;
      const out: TomlValue[] = [];
      for (;;) {
        gap();
        if (text[i] === ']') { i++; return out; }
        out.push(value(depth + 1));
        gap();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('a list is never closed');
      }
    }
    if (c === '{') {
      i++;
      const out = table('inline');
      for (;;) {
        gap();
        if (text[i] === '}') break;
        const path = keyPath();
        if (text[i] !== '=') fail('expected =');
        i++; spaces();
        assign(out, path, value(depth + 1));
        gap();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail('an inline table is never closed');
      }
      i++;
      return out;
    }
    const start = i;
    while (/[A-Za-z0-9+\-_.:]/.test(text[i] ?? '')) i++;
    if (/^\d{4}-\d\d-\d\d$/.test(text.slice(start, i)) && /^ \d\d:/.test(text.slice(i, i + 4))) { i++; while (/[0-9.:Zz+-]/.test(text[i] ?? '')) i++; }
    const raw = text.slice(start, i);
    if (raw === 'true' || raw === 'false') return raw === 'true';
    return NUMBER.test(raw) || DATE.test(raw) ? new TomlRaw(raw) : fail('expected a value', start);
  };

  const root = table('header');
  const statements: Statement[] = [];
  let current = root;
  let header: Statement | null = null;
  const openTable = (path: string[], list: boolean) => {
    let t = root;
    for (const k of path.slice(0, -1)) {
      let next = Object.hasOwn(t, k) ? t[k] : (t[k] = table('implied'));
      if (Array.isArray(next) && made.get(next) === 'list') next = next[next.length - 1];
      if (!isTable(next) || made.get(next) === 'inline') return fail('a table is defined twice');
      t = next;
    }
    const last = path[path.length - 1]!;
    const there = Object.hasOwn(t, last) ? t[last] : undefined;
    if (list) {
      if (there !== undefined && !(Array.isArray(there) && made.get(there) === 'list')) fail('a table is defined twice');
      const all = (there as TomlValue[] | undefined) ?? (t[last] = []);
      made.set(all as object, 'list');
      (all as TomlValue[]).push(current = table('header'));
    } else if (there === undefined) t[last] = current = table('header');
    else if (isTable(there) && made.get(there) === 'implied') { made.set(there, 'header'); current = there; }
    else fail('a table is defined twice');
  };

  while (i < text.length) {
    const start = i;
    spaces();
    if (i >= text.length || text[i] === '#' || atBreak()) { endLine(); continue; }
    if (text[i] === '[') {
      const list = text[i + 1] === '[';
      i += list ? 2 : 1;
      const path = keyPath();
      if (!text.startsWith(list ? ']]' : ']', i)) fail('a table name is never closed');
      i += list ? 2 : 1;
      openTable(path, list);
      endLine();
      header = { kind: list ? 'list' : 'table', path, header: null, start, end: i, from: 0, to: 0 };
      statements.push(header);
      continue;
    }
    const path = keyPath();
    if (text[i] !== '=') fail('expected =');
    i++; spaces();
    const from = i;
    const v = value();
    const to = i;
    assign(current, path, v);
    endLine();
    statements.push({ kind: 'kv', path: [...(header?.path ?? []), ...path], header, start, end: i, from, to });
  }
  return { value: root, statements };
}

const key = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : quote(k));
export const quote = (s: string) => JSON.stringify(s).replace(/\x7f/g, '\\u007f');
function write(v: TomlValue): string {
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'boolean') return String(v);
  if (v instanceof TomlRaw) return v.raw;
  if (Array.isArray(v)) return `[${v.map(write).join(', ')}]`;
  const all = Object.entries(v);
  return all.length ? `{ ${all.map(([k, x]) => `${key(k)} = ${write(x)}`).join(', ')} }` : '{}';
}

const under = (path: string[], parent: string[]) => path.length >= parent.length && parent.every((k, n) => path[n] === k);
export const same = (a: string[], b: string[]) => a.length === b.length && under(a, b);
/** Takes a part out, without leaving two blank lines where it was. */
export const cut = (text: string, from: number, to: number) => {
  const before = text.slice(0, from), after = text.slice(to);
  return before + (/(^|\n)\r?\n$/.test(before) || before === '' ? after.replace(/^(\r?\n)+/, '') : after);
};

/** Sets one value, or removes it (undefined). A table that isn't there yet is added at the end of the file. */
export function setToml(text: string, path: string[], value: TomlValue | undefined): string {
  const { statements } = parseToml(text);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const splice = (from: number, to: number, put: string) => text.slice(0, from) + put + text.slice(to);
  const lines = (at: number, put: string) => splice(at, at, (at > 0 && text[at - 1] !== '\n' ? nl : '') + put);

  // Inside an inline table: that one value is written again as a whole.
  const inline = statements.find((s) => s.kind === 'kv' && s.path.length < path.length && under(path, s.path));
  if (inline) {
    const raw = text.slice(inline.from, inline.to);
    if (/[\n#]/.test(raw)) throw new TomlError(text.slice(0, inline.from).split('\n').length, 'it is written in a form Strado can’t change safely');
    const at = parseToml(`v = ${raw}`).value.v;
    let t = at as TomlValue;
    const rest = path.slice(inline.path.length);
    for (const k of rest.slice(0, -1)) { if (!isTable(t)) break; t = t[k] ??= {}; }
    if (!isTable(t)) throw new TomlError(text.slice(0, inline.from).split('\n').length, 'expected a table');
    if (value === undefined) delete t[rest[rest.length - 1]!]; else t[rest[rest.length - 1]!] = value;
    return splice(inline.from, inline.to, write(at as TomlValue));
  }

  const exact = statements.find((s) => s.kind === 'kv' && same(s.path, path));
  if (exact && value !== undefined) return splice(exact.from, exact.to, write(value));

  const mine = statements.filter((s) => under(s.path, path));
  if (mine.length > 0) {
    // A table goes from its header to its last value; comments after that stay, they may be about what follows.
    const cuts: [number, number][] = [];
    for (const s of mine) {
      if (s.kind === 'kv') { if (!mine.includes(s.header!)) cuts.push([s.start, s.end]); continue; }
      cuts.push([s.start, statements.reduce((end, x) => (x.header === s ? x.end : end), s.end)]);
    }
    let out = text;
    for (const [from, to] of cuts.sort((a, b) => b[0] - a[0])) out = cut(out, from, to);
    return value === undefined ? out : setToml(out, path, value);
  }
  if (value === undefined) return text;

  const parent = path.slice(0, -1);
  const name = path[path.length - 1]!;
  const head = statements.find((s) => s.kind === 'table' && same(s.path, parent));
  const kvs = statements.filter((s) => s.kind === 'kv' && (head ? s.header === head : under(s.path, parent) && s.path.length > parent.length && (s.header?.path.length ?? 0) < parent.length));
  const beside = kvs[kvs.length - 1];
  if (parent.length > 1 && (head || beside)) {
    const indent = beside ? /^[ \t]*/.exec(text.slice(beside.start))![0] : '';
    const names = head ? [name] : path.slice(beside!.header?.path.length ?? 0);
    return lines((beside ?? head!).end, `${indent}${names.map(key).join('.')} = ${write(value)}${nl}`);
  }
  const deeper = statements.find((s) => s.kind !== 'kv' && s.path.length > parent.length && under(s.path, parent));
  if (parent.length > 1 && deeper) return lines(deeper.start, `[${parent.map(key).join('.')}]${nl}${key(name)} = ${write(value)}${nl}${nl}`);

  // A whole new table: its own values first, then one sub-table for each map, as `codex mcp add` does.
  if (!isTable(value)) throw new TomlError(1, 'expected a table');
  const flat = Object.entries(value).filter(([, v]) => !isTable(v));
  const maps = Object.entries(value).filter((e): e is [string, TomlTable] => isTable(e[1]));
  const block = (p: string[], all: [string, TomlValue][]) => [`[${p.map(key).join('.')}]`, ...all.map(([k, v]) => `${key(k)} = ${write(v)}`)].join(nl) + nl;
  const put = [block(path, flat), ...maps.map(([k, v]) => block([...path, k], Object.entries(v)))].join(nl);
  return lines(text.length, (text.trim() ? (/\n\r?\n$/.test(text) ? '' : nl) : '') + put);
}
