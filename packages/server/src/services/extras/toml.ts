// Just enough TOML to read Codex's config.toml: the server has no TOML parser
// among its dependencies and this only ever reads. Tables, arrays of tables,
// dotted and quoted keys, every string form, inline tables and arrays. Dates
// come back as text. Throws on anything it can't follow, so a broken file is
// reported rather than half read.
export type TomlTable = { [key: string]: unknown };

/** No prototype: `[__proto__]` in a config is just a name. */
const table = (): TomlTable => Object.create(null) as TomlTable;
const isTable = (v: unknown): v is TomlTable => typeof v === 'object' && v !== null && !Array.isArray(v);
const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
const MAX_DEPTH = 64;

export function parseToml(text: string): TomlTable {
  const s = text.replace(/^\uFEFF/, '');
  let i = 0;
  const fail = (): never => { throw new Error('not valid TOML'); };
  const blanks = () => { while (s[i] === ' ' || s[i] === '\t') i++; };
  const comment = () => { if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++; };
  const gaps = () => { for (;;) { const at = i; while (i < s.length && /\s/.test(s[i]!)) i++; comment(); if (i === at) return; } };
  const lineEnd = () => { blanks(); comment(); if (s[i] === '\r') i++; if (i < s.length && s[i] !== '\n') fail(); };

  const literal = (): string => {
    if (s.startsWith("'''", i)) {
      let end = s.indexOf("'''", i + 3);
      if (end < 0) fail();
      while (s[end + 3] === "'") end++;
      const raw = s.slice(i + 3, end);
      i = end + 3;
      return raw.replace(/^\r?\n/, '');
    }
    const end = s.indexOf("'", i + 1);
    const raw = s.slice(i + 1, end);
    if (end < 0 || raw.includes('\n')) fail();
    i = end + 1;
    return raw;
  };
  const basic = (): string => {
    const long = s.startsWith('"""', i);
    i += long ? 3 : 1;
    if (long) { if (s[i] === '\r') i++; if (s[i] === '\n') i++; }
    const out: string[] = [];
    for (;;) {
      const c = s[i];
      if (c === undefined || (!long && c === '\n')) return fail();
      if (c === '"' && (!long || s.startsWith('"""', i))) {
        i += long ? 3 : 1;
        // Up to two quotes may sit right before the closing three.
        while (long && s[i] === '"') { out.push('"'); i++; }
        return out.join('');
      }
      if (c !== '\\') { out.push(c); i++; continue; }
      const e = s[i + 1] ?? '';
      if (e === 'u' || e === 'U' || e === 'x') {
        const size = e === 'x' ? 2 : e === 'u' ? 4 : 8;
        const hex = s.slice(i + 2, i + 2 + size);
        if (hex.length !== size || !/^[\da-f]+$/i.test(hex) || parseInt(hex, 16) > 0x10ffff) fail();
        out.push(String.fromCodePoint(parseInt(hex, 16)));
        i += 2 + size;
      } else if (Object.hasOwn(ESCAPES, e)) { out.push(ESCAPES[e]!); i += 2; } else if (long && /^\\[ \t\r]*\n/.test(s.slice(i, i + 200))) {
        i++;
        while (i < s.length && /\s/.test(s[i]!)) i++;
      } else fail();
    }
  };
  const keys = (): string[] => {
    const path: string[] = [];
    for (;;) {
      blanks();
      if (s[i] === '"') path.push(basic());
      else if (s[i] === "'") path.push(literal());
      else {
        const at = i;
        while (i < s.length && /[\w-]/.test(s[i]!)) i++;
        if (i === at) fail();
        path.push(s.slice(at, i));
      }
      blanks();
      if (s[i] !== '.') return path;
      i++;
    }
  };
  /** The table at `path`, made on the way; through an array of tables it is the last one. */
  const into = (from: TomlTable, path: string[]): TomlTable => path.reduce((t, key) => {
    let next = (t[key] ??= table());
    if (Array.isArray(next)) next = next[next.length - 1];
    return isTable(next) ? next : fail();
  }, from);
  const pair = (into_: TomlTable, depth: number) => {
    const path = keys();
    if (s[i] !== '=') fail();
    i++;
    blanks();
    into(into_, path.slice(0, -1))[path[path.length - 1]!] = value(depth);
  };
  const value = (depth: number): unknown => {
    if (depth > MAX_DEPTH) fail();
    const c = s[i];
    if (c === '"') return basic();
    if (c === "'") return literal();
    if (c === '[') {
      const list: unknown[] = [];
      i++;
      for (;;) {
        gaps();
        if (s[i] === ']') { i++; return list; }
        list.push(value(depth + 1));
        gaps();
        if (s[i] === ',') i++;
        else if (s[i] !== ']') fail();
      }
    }
    if (c === '{') {
      const t = table();
      i++;
      for (;;) {
        gaps();
        if (s[i] === '}') { i++; return t; }
        pair(t, depth + 1);
        gaps();
        if (s[i] === ',') i++;
        else if (s[i] !== '}') fail();
      }
    }
    const at = i;
    while (i < s.length && !/[,\]}#\n]/.test(s[i]!)) i++;
    const word = s.slice(at, i).trim();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (/^[+-]?(?:\d[\w.:+-]*(?: \d[\w.:+-]*)?|inf|nan)$/.test(word)) {
      const n = Number(word.replace(/_/g, ''));
      return Number.isNaN(n) ? word : n;
    }
    return fail();
  };

  const root = table();
  let here = root;
  for (;;) {
    gaps();
    if (i >= s.length) return root;
    if (s[i] !== '[') { pair(here, 0); lineEnd(); continue; }
    const many = s[i + 1] === '[';
    i += many ? 2 : 1;
    const path = keys();
    if (!s.startsWith(many ? ']]' : ']', i)) fail();
    i += many ? 2 : 1;
    lineEnd();
    if (!many) { here = into(root, path); continue; }
    const parent = into(root, path.slice(0, -1));
    const list = (parent[path[path.length - 1]!] ??= []);
    if (!Array.isArray(list)) fail();
    (list as unknown[]).push((here = table()));
  }
}
