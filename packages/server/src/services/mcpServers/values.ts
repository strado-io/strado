// One server's settings in a form no agent owns, so they can be compared and
// copied: `${VAR}` is a reference here whatever the agent writes for it, and
// what an agent can't express is refused instead of written as plain text.
import type { McpAgentId, McpSecret, McpSettings, McpText } from './types.js';

/** Said to the person as is, so it never holds a value. */
export class Refusal extends Error {}

export type Part = string | { env: string; or?: string };
/** `raw` is a form only its own agent understands (Pi's !command, OpenCode's {file:…}). */
export type Val = Part[] | { raw: string; agent: McpAgentId };
export type Spec =
  | { kind: 'local'; command: Val; args: Val[]; env: Record<string, Val>; cwd?: Val }
  | { kind: 'remote'; transport: 'http' | 'sse' | 'ws'; url: Val; headers: Record<string, Val> };

/** `value`: an environment variable's or header's. `text`: any other field. Pi reads references only in the first. */
export type Spot = 'value' | 'text';
export const LABELS: Record<McpAgentId, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', pi: 'Pi' };

const NAME = '[A-Za-z_][A-Za-z0-9_]*';
const join = (parts: Part[]): Part[] => parts.reduce<Part[]>((out, p) => {
  const last = out[out.length - 1];
  if (typeof p === 'string' && typeof last === 'string') out[out.length - 1] = last + p;
  else if (p !== '') out.push(p);
  return out;
}, []);
/** Splits at each match; `read` answers the part it stands for. */
function split(text: string, re: RegExp, read: (m: RegExpExecArray) => Part): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) { out.push(text.slice(at, m.index), read(m)); at = m.index + m[0].length; }
  return join([...out, text.slice(at)]);
}
const claudeRef = () => new RegExp(`\\$\\{(${NAME})(?::-([^}]*))?\\}`, 'g');

/** Reads what an agent's file says. Text typed in the form is read as Claude's. */
export function readVal(agent: McpAgentId, text: string, spot: Spot): Val {
  if (agent === 'claude') return split(text, claudeRef(), (m) => (m[2] === undefined ? { env: m[1]! } : { env: m[1]!, or: m[2] }));
  if (agent === 'opencode') {
    const odd = /\{file:[^}]+\}/.test(text) || [...text.matchAll(/\{env:([^}]+)\}/g)].some((m) => !new RegExp(`^${NAME}$`).test(m[1]!));
    return odd ? { raw: text, agent } : split(text, /\{env:([^}]+)\}/g, (m) => ({ env: m[1]! }));
  }
  if (agent === 'pi' && spot === 'value') {
    if (text.startsWith('!')) return { raw: text, agent };
    return split(text, new RegExp(`\\$([$!])|\\$\\{(${NAME})\\}|\\$(${NAME})`, 'g'), (m) => m[1] ?? { env: (m[2] ?? m[3])! });
  }
  return text === '' ? [] : [text];
}

/** Writes it the way `agent` reads it, or refuses. */
export function writeVal(agent: McpAgentId, val: Val, spot: Spot): string {
  const label = LABELS[agent];
  if (!Array.isArray(val)) {
    if (val.agent === agent) return val.raw;
    throw new Refusal(`One of its values is worked out by ${LABELS[val.agent]} from a command or a file, which ${label} can’t do.`);
  }
  const text = val.map((p) => {
    if (typeof p === 'string') return agent === 'pi' && spot === 'value' ? p.replace(/\$/g, '$$$$') : p;
    if (agent === 'claude') return p.or === undefined ? `\${${p.env}}` : `\${${p.env}:-${p.or}}`;
    if (p.or !== undefined) throw new Refusal(`It uses \${${p.env}} with a fallback value, which ${label} doesn’t support.`);
    if (agent === 'opencode') return `{env:${p.env}}`;
    if (agent === 'pi' && spot === 'value') return `\${${p.env}}`;
    throw new Refusal(`${label} can’t read \${${p.env}} from your environment in this place.`);
  }).join('');
  // Pi would run it as a command.
  if (agent === 'pi' && spot === 'value' && text.startsWith('!')) return `$${text}`;
  // Plain text that this agent would read as a reference: neither has a way to write it.
  const back = readVal(agent, text, spot);
  if (!Array.isArray(back) || !sameVal(back, val)) throw new Refusal(`One of its values has text that ${label} would replace with something else.`);
  return text;
}

export const sameVal = (a: Val, b: Val): boolean => JSON.stringify(Array.isArray(a) ? join(a) : a) === JSON.stringify(Array.isArray(b) ? join(b) : b);
const sorted = (r: Record<string, Val>, fold: boolean) => Object.entries(r).map(([k, v]) => [fold ? k.toLowerCase() : k, v] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1));
export function sameSpec(a: Spec, b: Spec): boolean {
  const flat = (s: Spec) => JSON.stringify(s.kind === 'local' ? [s.command, s.args, s.cwd ?? null, sorted(s.env, false)] : [s.transport, s.url, sorted(s.headers, true)]);
  return flat(a) === flat(b);
}

// Showing one without its secrets. When in doubt it is hidden: a hidden part
// can still be kept in an edit, a shown one can't be taken back.
export const MASK = '••••';
const SECRET = /pass(word|wd|phrase)?|secret|token|api[-_]?key|(^|[-_.])(key|pat|pwd|pw|sig|dsn|auth)($|[-_.])|(access|private|signing)[-_]?key|authorization|bearer|credential|cookie|session|signature|connection[-_]?string/i;
const KNOWN = /^(sk|pk|rk|gh[pousr]|github_pat|glpat|xox[a-z]|xapp|AKIA|ASIA|ya29|eyJ|lin_api|ntn|secret|figd|npm|hf|AIza|dop_v1|sbp|shpat|whsec|pat)[-_.A-Za-z0-9]{12,}$/;
export function tokenLike(s: string): boolean {
  if (KNOWN.test(s) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(s)) return true;
  return (s.match(/[A-Za-z0-9+=]{16,}/g) ?? []).some((run) => (/\d/.test(run) && /[A-Za-z]/.test(run)) || (run.length >= 24 && /[a-z]/.test(run) && /[A-Z]{2}/.test(run)));
}
const onlyRefs = (s: string) => s.replace(claudeRef(), '').trim() === '';
const hide = (s: string) => (s === '' || onlyRefs(s) ? s : MASK);

function maskUrl(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/is.exec(url);
  if (!m) return MASK;
  const at = m[2]!.lastIndexOf('@');
  const host = at < 0 ? m[2]! : `${hide(m[2]!.slice(0, at))}@${m[2]!.slice(at + 1)}`;
  const path = m[3]!.split('/').map((p) => (tokenLike(p) ? MASK : p)).join('/');
  const query = m[4]?.slice(1).split('&').map((q) => { const e = q.indexOf('='); return e < 0 ? hide(q) : `${q.slice(0, e)}=${hide(q.slice(e + 1))}`; }).join('&');
  return m[1]! + host + path + (query === undefined ? '' : `?${query}`) + (m[5] ? `#${hide(m[5].slice(1))}` : '');
}
/** Hides what looks like a credential anywhere in some text. */
export function maskText(text: string): string {
  return text
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>]+/gi, maskUrl)
    .replace(/\b(Bearer|Basic|Token)\s+([^\s"'`]+)/gi, (_m, k: string, v: string) => `${k} ${hide(v)}`)
    .replace(/(["']?)([A-Za-z0-9_.-]+)\1(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s"'`,;&}]+)/g, (all: string, q: string, name: string, eq: string, v: string) => {
      // A URL's own parts were handled above.
      if (v.startsWith('//') || v.includes(MASK)) return all;
      return SECRET.test(name) || tokenLike(v.replace(/^["']|["']$/g, '')) ? `${q}${name}${q}${eq}${hide(v)}` : all;
    })
    .split(/(\s+)/).map((w) => (w.includes(MASK) || onlyRefs(w) || /:\/\/|^[@~./]/.test(w) ? w : tokenLike(w) ? MASK : w)).join('');
}

/** In the form's own `${VAR}` writing. A fallback can be a credential, so it is always hidden. */
const plain = (val: Val): string => (Array.isArray(val)
  ? val.map((p) => (typeof p === 'string' ? p : `\${${p.env}${p.or === undefined ? '' : `:-${MASK}`}}`)).join('') : MASK);
const shown = (text: string, was = text): McpText => (text !== was || text.includes(MASK) ? { text, hidden: true } : { text });
export const showText = (val: Val): McpText => { const t = plain(val); return shown(maskText(t), t); };
export const showUrl = (val: Val): McpText => { const t = plain(val); return shown(t.includes('://') ? maskUrl(t) : maskText(t), t); };
export function showArgs(args: Val[]): McpText[] {
  const all = args.map(plain);
  return all.map((t, n) => {
    const before = all[n - 1] ?? '';
    // `--token x`, and `--header "X: y"` or `--env X=y`, whose name may say nothing.
    if (/^--?[A-Za-z]/.test(before) && !before.includes('=') && SECRET.test(before.replace(/^-+/, '')) && !t.startsWith('-')) return shown(hide(t), t);
    if (/^(-H|-e|--headers?|--env)$/i.test(before)) return shown(t.replace(/^([^:=]+[:=]\s*)([\s\S]+)$/, (_m, k: string, v: string) => k + hide(v)), t);
    return shown(maskText(t), t);
  });
}
const showNamed = (all: Record<string, Val>): McpSecret[] => Object.entries(all).map(([name, v]) => {
  const parts = Array.isArray(v) ? v.filter((p) => typeof p !== 'string' || !/^(Bearer|Basic|Token) $/i.test(p)) : [];
  const only = parts.length === 1 ? parts[0]! : '';
  return typeof only === 'object' && only.or === undefined ? { name, from: only.env } : { name };
});
export function showSpec(s: Spec): McpSettings {
  return s.kind === 'local'
    ? { kind: 'local', command: showText(s.command), args: showArgs(s.args), env: showNamed(s.env), ...(s.cwd ? { cwd: showText(s.cwd) } : {}) }
    : { kind: 'remote', transport: s.transport, url: showUrl(s.url), headers: showNamed(s.headers) };
}
