// The top of a SKILL.md. The server has no YAML parser among its dependencies
// and only needs two text values, so this reads exactly those, the way YAML
// would, and reports what the agents trip over.

/** `loose`: not valid YAML, but Claude, Codex and OpenCode repair it and Pi does not.
 * `broken`: only Claude still loads it. `none`: there is no frontmatter. */
export type FrontKind = 'ok' | 'loose' | 'broken' | 'none';
export type Front = {
  kind: FrontKind;
  name?: string;
  description?: string;
  /** In plain words. */
  problem?: string;
  /** Codex does not recognise the frontmatter behind a byte order mark. */
  bom?: boolean;
  /** `user-invocable: false`: it has no /command in Claude. */
  hidden?: boolean;
};

const CLOSE = /^---[ \t]*$/;

/** True when `head`, the start of a longer file, already holds the whole frontmatter. */
export function frontIsComplete(head: string): boolean {
  const lines = head.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!CLOSE.test(lines[0]!)) return true;
  // The last line may be cut in half.
  return lines.slice(1, -1).some((l) => CLOSE.test(l));
}

class Bad extends Error {
  constructor(message: string, readonly loose?: string) { super(message); }
}

export function parseFront(raw: string): Front {
  const bom = raw.startsWith('\uFEFF') || undefined;
  const lines = (bom ? raw.slice(1) : raw).split(/\r?\n/);
  if (!CLOSE.test(lines[0]!)) {
    return { kind: 'none', bom, problem: 'SKILL.md has to start with a line of three dashes, then name and description.' };
  }
  const end = lines.findIndex((l, i) => i > 0 && CLOSE.test(l));
  if (end < 0) return { kind: 'broken', bom, problem: 'The block at the top of SKILL.md is never closed with a line of three dashes.' };

  // Split into top-level keys, each with the lines that belong to it.
  const keys = new Map<string, { first: string; rest: string[] }>();
  let current: { first: string; rest: string[] } | undefined;
  for (const line of lines.slice(1, end)) {
    if (line.startsWith('\t') && line.trim()) return { kind: 'broken', bom, problem: 'The top of SKILL.md is indented with a tab. Use spaces, or some agents won\'t load the skill.' };
    const key = /^(?:"([^"]+)"|'([^']+)'|([^\s#"'\-[\]{}:][^:]*?|-[^\s:][^:]*?))[ \t]*:(?:[ \t]+(.*))?$/.exec(line);
    if (key) {
      const name = key[1] ?? key[2] ?? key[3]!;
      if (keys.has(name)) return { kind: 'broken', bom, problem: `"${name}" is there twice at the top of SKILL.md.` };
      current = { first: (key[4] ?? '').trim(), rest: [] };
      keys.set(name, current);
    } else if (line.trim() === '' || /^\s/.test(line) || line.startsWith('#') || /^-(\s|$)/.test(line)) {
      current?.rest.push(line);
    } else {
      return { kind: 'broken', bom, problem: `The top of SKILL.md has a line that is not "key: value": ${line.trim().slice(0, 60)}` };
    }
  }

  const out: Front = { kind: 'ok', bom };
  for (const field of ['name', 'description'] as const) {
    const at = keys.get(field);
    if (!at) continue;
    try {
      out[field] = scalar(at.first, at.rest).trim() || undefined;
    } catch (err) {
      const bad = err as Bad;
      out.problem ??= `The ${field} in SKILL.md ${bad.message}`;
      if (bad.loose === undefined) out.kind = 'broken';
      else { out[field] = bad.loose.trim(); if (out.kind === 'ok') out.kind = 'loose'; }
    }
  }
  out.hidden = /^false\b/i.test(keys.get('user-invocable')?.first ?? '') || undefined;
  if (!out.description) out.problem ??= 'SKILL.md has no description, so agents can\'t tell when to use it. Codex and Pi don\'t load it.';
  else if (bom) out.problem ??= 'SKILL.md starts with an invisible byte order mark, so Codex doesn\'t load it.';
  return out;
}

function scalar(first: string, rest: string[]): string {
  const block = /^([|>])([+-]?)([1-9]?)([+-]?)(?:\s+#.*)?$/.exec(first);
  if (block) return blockText(rest, block[1] === '>', block[3] ? Number(block[3]) : 0);
  // Comment lines can sit before a value that starts on its own line, not inside it.
  const more = rest.map((l) => l.trim());
  if (!first || first.startsWith('#')) {
    while (more.length && (more[0] === '' || more[0]!.startsWith('#'))) more.shift();
    first = more.shift() ?? '';
    if (/^-(\s|$)/.test(first) || /^[\w-]+:(\s|$)/.test(first)) throw new Bad('has to be text, not a list.');
  }
  if (first.startsWith('"') || first.startsWith("'")) return quoted(first[0]!, fold([first, ...more]));
  if (/^[[{]/.test(first)) throw new Bad('has to be text. Put it in quotes.');
  if (/^[&*!@`%|>]/.test(first)) throw new Bad(`can't start with ${first[0]}. Put it in quotes.`);
  const text = fold([first, ...more].map((l) => l.replace(/(^|\s)#.*$/, '').trimEnd()));
  if (/^(null|~)$/i.test(text)) return '';
  if (/^(true|false|[-+]?\d[\d_]*(\.\d*)?)$/i.test(text)) throw new Bad('has to be text. Put it in quotes.');
  if (/:(\s|$)/.test(text)) throw new Bad('has a colon in it. Put it in quotes, or some agents won\'t load the skill.', text);
  return text;
}

/** YAML line folding: a line break is a space, an empty line is a line break. */
function fold(lines: string[]): string {
  let out = lines[0] ?? '';
  let blanks = 0;
  for (const line of lines.slice(1)) {
    if (line === '') { blanks++; continue; }
    out += blanks ? '\n'.repeat(blanks) : out ? ' ' : '';
    out += line;
    blanks = 0;
  }
  return out;
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0', b: '\b', f: '\f', e: '\x1b', _: '\u00a0' };

function quoted(mark: string, text: string): string {
  let out = '';
  let i = 1;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (c === mark) {
      if (mark === "'" && text[i + 1] === "'") { out += "'"; i++; continue; }
      break;
    }
    if (mark === '"' && c === '\\') {
      const hex = /^(?:x([0-9a-f]{2})|u([0-9a-f]{4})|U([0-9a-f]{8}))/i.exec(text.slice(i + 1));
      if (hex) {
        const code = parseInt(hex[1] ?? hex[2] ?? hex[3]!, 16);
        out += code <= 0x10ffff ? String.fromCodePoint(code) : '';
        i += hex[0].length;
      } else { const e = text[++i] ?? ''; out += ESCAPES[e] ?? e; }
      continue;
    }
    out += c;
  }
  if (i >= text.length) throw new Bad('starts with a quote that is never closed.');
  if (!/^\s*(#.*)?$/.test(text.slice(i + 1))) throw new Bad('has text after its closing quote.');
  return out;
}

function blockText(rest: string[], folded: boolean, given: number): string {
  const indent = given || (rest.find((l) => l.trim())?.search(/\S/) ?? 0);
  const lines = rest.map((l) => (l.trim() ? l.slice(Math.min(indent, l.search(/\S/))) : ''));
  while (lines.length && !lines.at(-1)) lines.pop();
  if (!folded) return lines.join('\n');
  // Lines indented further than the block keep their own breaks.
  let out = lines[0] ?? '';
  let blanks = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line) { blanks++; continue; }
    const kept = /^\s/.test(line) || /^\s/.test(lines[i - 1 - blanks] ?? '');
    out += kept ? '\n'.repeat(blanks + 1) : blanks ? '\n'.repeat(blanks) : ' ';
    out += line;
    blanks = 0;
  }
  return out;
}

export function newSkillText(name: string, description: string, instructions: string): string {
  // A JSON string is also a valid double-quoted YAML string, whatever is in it.
  const line = JSON.stringify(description.replace(/\s+/g, ' ').trim());
  return `---\nname: ${name}\ndescription: ${line}\n---\n\n${instructions.trim()}\n`;
}
