// The MCP form's data: what is typed, what is left as it was, and pasted JSON.
import type { McpAgentId, McpGiven, McpGivenSettings, McpSettings, McpText } from '../../../apiMcp';

/** `keep`: an existing value left as is, by where it is; `shown` is what can be seen of it. Typing drops it. */
export type Field = { key: number; text: string; keep?: string; shown?: string; hidden?: boolean };
export type NamedField = { key: number; name: string; value: Field };
export type McpDraft = {
  name: string;
  kind: 'local' | 'remote';
  transport: 'http' | 'sse' | 'ws';
  command: Field; args: Field[]; env: NamedField[]; cwd?: Field;
  url: Field; headers: NamedField[];
  agents: McpAgentId[];
};

let keys = 0;
export const field = (text = ''): Field => ({ key: ++keys, text });
export const pair = (name = '', text = ''): NamedField => ({ key: ++keys, name, value: field(text) });
const kept = (keep: string, t: McpText): Field => ({ key: ++keys, text: t.hidden ? '' : t.text, keep, shown: t.text, hidden: t.hidden });
const secret = (s: { name: string; from?: string }): NamedField => ({ key: ++keys, name: s.name, value: { key: ++keys, text: '', keep: s.name, shown: s.from ? `Read from ${s.from}` : 'Saved value, hidden', hidden: true } });

export const emptyDraft = (agents: McpAgentId[]): McpDraft => ({ name: '', kind: 'local', transport: 'http', command: field(), args: [], env: [], url: field(), headers: [], agents });
export function draftOf(name: string, s: McpSettings): McpDraft {
  const d = { ...emptyDraft([]), name };
  return s.kind === 'local'
    ? { ...d, command: kept('command', s.command), args: s.args.map((a, n) => kept(String(n), a)), env: s.env.map(secret), ...(s.cwd ? { cwd: kept('cwd', s.cwd) } : {}) }
    : { ...d, kind: 'remote', transport: s.transport, url: kept('url', s.url), headers: s.headers.map(secret) };
}

/** A visible value typed back to what it was is the same as not touching it. */
const give = (f: Field): McpGiven => (f.keep !== undefined && (f.hidden || f.text === f.shown) ? { keep: f.keep } : { text: f.text });
export function settingsOf(d: McpDraft): McpGivenSettings {
  const named = (all: NamedField[]) => all.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), value: give(p.value) }));
  const line = (f: Field): McpGiven => { const g = give(f); return 'text' in g ? { text: g.text.trim() } : g; };
  return d.kind === 'local'
    ? { kind: 'local', command: line(d.command), args: d.args.filter((a) => a.hidden || a.text !== '' || a.shown === '').map(give), env: named(d.env), ...(d.cwd ? { cwd: line(d.cwd) } : {}) }
    : { kind: 'remote', transport: d.transport, url: line(d.url), headers: named(d.headers) };
}

const filled = (f: Field) => (f.keep !== undefined && !!f.hidden) || !!f.text.trim();
/** Why it can't be sent yet, or null. The server checks everything again. */
export function draftProblem(d: McpDraft, taken: string[], adding: boolean): string | null {
  if (adding) {
    if (!d.name.trim()) return 'it needs a name';
    const no = mcpNameProblem(d.name.trim(), taken);
    if (no) return `the name can’t be used: ${no}`;
  }
  if (d.kind === 'local') { if (!filled(d.command)) return 'it needs a command'; }
  else if (!filled(d.url)) return 'it needs an address';
  else if (!d.url.hidden && !/^(https?|wss?):\/\/\S+$|^\$\{\w+/.test(d.url.text.trim())) return 'the address must start with https:// or http://';
  const what = d.kind === 'local' ? 'variable' : 'header';
  const all = d.kind === 'local' ? d.env : d.headers;
  if (all.some((p) => !p.name.trim() && (p.value.text || p.value.hidden))) return `a ${what} has a value but no name`;
  const names = all.map((p) => p.name.trim()).filter(Boolean);
  if (new Set(names).size < names.length) return `two ${what}s have the same name`;
  return adding && !d.agents.length ? 'it needs at least one agent' : null;
}
export function mcpNameProblem(name: string, taken: string[]): string | null {
  if (!name) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return 'Use only letters, digits, hyphens and underscores.';
  if (name.length > 64) return 'Keep it to 64 characters.';
  return taken.includes(name) ? 'You already have a server with this name.' : null;
}

/** A command line in its words, quotes respected. */
export function words(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/(?:[^\s"']+|"(?:\\.|[^"\\])*"|'[^']*'|["'])+/g)) {
    out.push(m[0].replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_all, d?: string, s?: string) => (d === undefined ? s! : d.replace(/\\(["\\$`])/g, '$1'))));
  }
  return out;
}
/** `npx -y thing` typed as the command: the rest are its arguments. A path with a space in it stays whole. */
export function splitCommand(d: McpDraft): McpDraft {
  const text = d.command.text.trim();
  if (d.command.keep !== undefined && text === d.command.shown) return d;
  if (!/\s/.test(text) || /^[/~]/.test(text)) return d;
  const [command = '', ...rest] = words(text);
  return { ...d, command: field(command), args: [...rest.map(field), ...d.args] };
}

export type Pasted = { name: string; draft: Partial<McpDraft>; left: string[] };
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Servers in pasted JSON: `mcpServers`, VS Code's `servers`, OpenCode's `mcp`, or one entry by itself. A string says what is wrong. */
export function readPasted(text: string): Pasted[] | string {
  const read = (t: string): unknown => { try { return JSON.parse(t); } catch { return undefined; } };
  // Docs often show one entry without the braces around it.
  const root = read(text) ?? read(`{${text.trim().replace(/,$/, '')}}`);
  if (root === undefined) return 'This isn’t valid JSON. Copy the whole block, with its first and last brace.';
  if (!isMap(root)) return 'This isn’t a server’s settings.';
  const mcp = root.mcp;
  const found = root.mcpServers ?? root.servers ?? (isMap(mcp) ? mcp.servers ?? mcp : undefined) ?? (isEntry(root) ? { '': root } : root);
  const all = isMap(found) ? Object.entries(found).flatMap(([name, v]) => { const p = isEntry(v) ? entry(name, v) : null; return p ? [p] : []; }) : [];
  return all.length ? all : 'There is no server in this. It needs a "command" or a "url".';
}
const isEntry = (v: unknown): v is Record<string, unknown> => isMap(v) && (typeof v.command === 'string' || Array.isArray(v.command) || typeof v.url === 'string' || typeof v.serverUrl === 'string');
const USED = ['type', 'transport', 'command', 'args', 'env', 'environment', 'cwd', 'url', 'serverUrl', 'headers', 'enabled', 'disabled'];
function entry(name: string, v: Record<string, unknown>): Pasted {
  const ref = (x: unknown) => String(x).replace(/\{env:(\w+)\}/g, (all, n: string, at: number, s: string) => (s[at - 1] === '$' ? all : `\${${n}}`)).replace(/\$\{env:(\w+)\}/g, '${$1}');
  const pairs = (m: unknown) => (isMap(m) ? Object.entries(m).map(([k, x]) => pair(k, ref(x))) : []);
  const left = Object.keys(v).filter((k) => !USED.includes(k));
  const url = v.url ?? v.serverUrl;
  if (typeof url === 'string') {
    const type = String(v.type ?? v.transport ?? '');
    return { name, left, draft: { kind: 'remote', transport: type === 'sse' ? 'sse' : type === 'ws' ? 'ws' : 'http', url: field(ref(url)), headers: pairs(v.headers) } };
  }
  const [command, ...args] = [v.command, Array.isArray(v.args) ? v.args : []].flat(2);
  return { name, left, draft: { kind: 'local', command: field(ref(command)), args: args.map((a) => field(ref(a))), env: pairs(v.env ?? v.environment), ...(typeof v.cwd === 'string' ? { cwd: field(ref(v.cwd)) } : {}) } };
}
