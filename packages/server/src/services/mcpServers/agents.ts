// How each agent writes one MCP server, and the names it takes.
import { Refusal, LABELS, readVal, writeVal, type Spec, type Val, type Spot } from './values.js';
import { TomlRaw } from './toml.js';
import type { McpAgentId } from './types.js';

export type Raw = Record<string, unknown>;
export const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof TomlRaw);

/** The fields Strado understands; the rest are an agent's own extras. */
const FIELDS: Record<McpAgentId, string[]> = {
  claude: ['type', 'command', 'args', 'env', 'url', 'headers'],
  codex: ['command', 'args', 'env', 'env_vars', 'cwd', 'url', 'http_headers', 'env_http_headers', 'bearer_token_env_var', 'enabled'],
  opencode: ['type', 'command', 'cwd', 'environment', 'url', 'headers', 'enabled', 'disabled'],
  pi: ['type', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'enabled'],
};
export const extrasOf = (agent: McpAgentId, raw: Raw): string[] => Object.keys(raw).filter((k) => !FIELDS[agent].includes(k)).sort();

const odd = () => new Refusal('It is written in a way Strado doesn’t understand.');
const str = (v: unknown): string => { if (typeof v !== 'string') throw odd(); return v; };
const list = (v: unknown): string[] => { if (v === undefined) return []; if (!Array.isArray(v)) throw odd(); return v.map(str); };
const map = (v: unknown): [string, string][] => { if (v === undefined || v === null) return []; if (!isObject(v)) throw odd(); return Object.entries(v).map(([k, x]) => [k, str(x)]); };

export function decode(agent: McpAgentId, raw: unknown): Spec {
  if (!isObject(raw)) throw odd();
  const val = (v: unknown, spot: Spot = 'text') => readVal(agent, str(v), spot);
  const vals = (v: unknown): Record<string, Val> => Object.fromEntries(map(v).map(([k, x]) => [k, val(x, 'value')]));
  const cwd = raw.cwd === undefined || agent === 'claude' ? {} : { cwd: val(raw.cwd) };
  if (agent === 'opencode') {
    if (raw.type === 'remote') return { kind: 'remote', transport: 'http', url: val(raw.url), headers: vals(raw.headers) };
    const [command, ...args] = list(raw.command);
    if (raw.type !== 'local' || command === undefined) throw odd();
    return { kind: 'local', command: val(command), args: args.map((a) => val(a)), env: vals(raw.environment), ...cwd };
  }
  if (agent === 'codex') {
    if (raw.url !== undefined) {
      return { kind: 'remote', transport: 'http', url: val(raw.url), headers: {
        ...vals(raw.http_headers),
        ...Object.fromEntries(map(raw.env_http_headers).map(([k, env]) => [k, [{ env }]])),
        ...(raw.bearer_token_env_var === undefined ? {} : { Authorization: ['Bearer ', { env: str(raw.bearer_token_env_var) }] }),
      } };
    }
    const passed = raw.env_vars === undefined ? [] : raw.env_vars;
    if (!Array.isArray(passed)) throw odd();
    const names = passed.map((v) => (isObject(v) ? str(v.name) : str(v)));
    return { kind: 'local', command: val(raw.command), args: list(raw.args).map((a) => val(a)),
      env: { ...Object.fromEntries(names.map((env) => [env, [{ env }]])), ...vals(raw.env) }, ...cwd };
  }
  const type = raw.type ?? (raw.url !== undefined && agent === 'pi' ? 'http' : 'stdio');
  if (type === 'stdio') return { kind: 'local', command: val(raw.command), args: list(raw.args).map((a) => val(a)), env: vals(raw.env), ...cwd };
  const transport = type === 'streamable-http' ? 'http' : type;
  if (transport !== 'http' && transport !== 'sse' && transport !== 'ws') throw odd();
  return { kind: 'remote', transport, url: val(raw.url), headers: vals(raw.headers) };
}

const some = <T extends object>(k: string, v: T): Raw => (Object.keys(v).length ? { [k]: v } : {});

/** The fields for a server in this agent, or a refusal when it can't hold them. */
export function encode(agent: McpAgentId, s: Spec): Raw {
  const put = (v: Val, spot: Spot = 'text') => writeVal(agent, v, spot);
  const puts = (r: Record<string, Val>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, put(v, 'value')]));
  if (s.kind === 'remote' && s.transport !== 'http' && agent !== 'claude') {
    throw new Refusal(s.transport === 'sse' ? `It uses the older SSE connection, which Strado can only set up in Claude.` : `It uses a WebSocket, which Strado can only set up in Claude.`);
  }
  if (s.kind === 'local' && s.cwd && agent === 'claude') throw new Refusal('It starts in a folder of its own, which Claude has no setting for.');
  const cwd = s.kind === 'local' && s.cwd ? { cwd: put(s.cwd) } : {};
  if (agent === 'opencode') {
    return s.kind === 'local'
      ? { type: 'local', command: [put(s.command), ...s.args.map((a) => put(a))], ...some('environment', puts(s.env)), ...cwd }
      : { type: 'remote', url: put(s.url), ...some('headers', puts(s.headers)) };
  }
  if (agent === 'codex') {
    // Codex replaces nothing inside a value; it has fields that name a variable instead.
    const text: Record<string, Val> = {}, named: Record<string, string> = {};
    let bearer: string | undefined;
    for (const [k, v] of Object.entries(s.kind === 'local' ? s.env : s.headers)) {
      const [a, b] = Array.isArray(v) ? v : [];
      if (Array.isArray(v) && v.length === 1 && typeof a === 'object' && a.or === undefined && (s.kind === 'remote' || a.env === k)) named[k] = a.env;
      else if (Array.isArray(v) && s.kind === 'remote' && /^authorization$/i.test(k) && v.length === 2 && a === 'Bearer ' && typeof b === 'object' && b.or === undefined) bearer = b.env;
      else text[k] = v;
    }
    return s.kind === 'local'
      ? { command: put(s.command), ...some('args', s.args.map((a) => put(a))), ...(Object.keys(named).length ? { env_vars: Object.keys(named) } : {}), ...cwd, ...some('env', puts(text)) }
      : { url: put(s.url), ...(bearer === undefined ? {} : { bearer_token_env_var: bearer }), ...some('http_headers', puts(text)), ...some('env_http_headers', named) };
  }
  if (s.kind === 'local') return { ...(agent === 'claude' ? { type: 'stdio' } : {}), command: put(s.command), args: s.args.map((a) => put(a)), ...some('env', puts(s.env)), ...cwd };
  return { ...(agent === 'claude' ? { type: s.transport } : {}), url: put(s.url), ...some('headers', puts(s.headers)) };
}

export const equal = (a: unknown, b: unknown): boolean => {
  if (a instanceof TomlRaw || b instanceof TomlRaw) return a instanceof TomlRaw && b instanceof TomlRaw && a.raw === b.raw;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, n) => equal(x, b[n]));
  if (!isObject(a) || !isObject(b)) return Object.is(a, b);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]));
};

/** The entry with new settings: what didn't change stays as the person wrote it, extras included. */
export function revise(agent: McpAgentId, raw: Raw, next: Spec): Raw {
  const was = decode(agent, raw);
  const now = encode(agent, next);
  if (was.kind !== next.kind) {
    // Codex won't start with a leftover field of the other kind, so extras don't carry over.
    const off = ['enabled', 'disabled'].filter((k) => k in raw);
    return { ...now, ...Object.fromEntries(off.map((k) => [k, raw[k]])) };
  }
  const before = encode(agent, was);
  const out: Raw = { ...raw };
  for (const k of new Set([...Object.keys(before), ...Object.keys(now)])) {
    if (equal(before[k], now[k])) continue;
    if (now[k] === undefined) delete out[k];
    else if (isObject(now[k]) && isObject(before[k]) && isObject(raw[k])) {
      const [a, b, r] = [before[k] as Raw, now[k] as Raw, raw[k] as Raw];
      out[k] = Object.fromEntries(Object.entries(b).map(([n, v]) => [n, equal(a[n], v) ? r[n] : v]));
    } else out[k] = now[k];
  }
  return out;
}

export const isOn = (raw: Raw): boolean => raw.enabled !== false && raw.disabled !== true;
/** Every agent but Claude, whose switch is a list in another file. `nested`: OpenCode 2's own shape. */
export function turn(raw: Raw, on: boolean, nested: boolean): Raw {
  const { enabled, disabled, ...rest } = raw;
  if (nested) return on ? rest : { ...rest, disabled: true };
  if (on) return enabled === undefined && disabled === undefined ? raw : { ...rest, enabled: true };
  return { ...rest, enabled: false };
}

const RESERVED = ['workspace', 'computer-use', 'claude-in-chrome'];
/** Why this agent can't have a server by this name, or null. */
export function nameProblem(agent: McpAgentId, name: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return `${LABELS[agent]} only takes letters, digits, hyphens and underscores in a server’s name.`;
  if (agent === 'claude' && RESERVED.includes(name)) return `Claude keeps the name “${name}” for itself.`;
  if (agent === 'opencode' && (name === 'servers' || name === 'timeout')) return `OpenCode uses “${name}” for something else.`;
  return null;
}
