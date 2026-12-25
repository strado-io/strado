// The MCP servers of every agent as one list, and the changes to it. Which
// file and shape each agent has is in types.ts.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../../errors.js';
import { claudeMcpEntry } from '../claudeMcp.js';
import { mainCheckout } from '../extras/read.js';
import { activeVersion } from '../skills/plugins.js';
import { decode, encode, equal, extrasOf, isObject, isOn, nameProblem, revise, turn, type Raw } from './agents.js';
import { at, editDoc, parseDoc, readDoc, setEntry, tilde, type File } from './files.js';
import { setJson } from './jsonEdit.js';
import { LABELS, MASK, Refusal, readVal, sameSpec, showArgs, showSpec, showText, showUrl, type Spec, type Spot, type Val } from './values.js';
import type { McpAgent, McpAgentId, McpAgentUse, McpChange, McpEdit, McpGiven, McpGivenSettings, McpList, McpNamed, McpResult, McpServer, McpText, NewMcpServer } from './types.js';

export const MCP_AGENTS: McpAgentId[] = ['claude', 'codex', 'opencode', 'pi'];
export type McpCtx = { home: string; worktree?: string };

/** Where an agent's servers can be: a file, and the map in it. */
type Place = { file: File; base: string[]; nested: boolean };
const place = (format: File['format'], base: string[], ...parts: string[]): Place => ({ file: { path: path.join(...parts), format }, base, nested: base[1] === 'servers' });
const opencodeFiles = (...dir: string[]): Place[] => ['opencode.json', 'opencode.jsonc'].flatMap((f) => [place('jsonc', ['mcp'], ...dir, f), place('jsonc', ['mcp', 'servers'], ...dir, f)]);

const PERSONAL: Record<McpAgentId, (home: string) => Place[]> = {
  claude: (h) => [place('json', ['mcpServers'], h, '.claude.json')],
  codex: (h) => [place('toml', ['mcp_servers'], h, '.codex', 'config.toml')],
  opencode: (h) => opencodeFiles(h, '.config', 'opencode'),
  pi: (h) => [place('json', ['mcpServers'], h, '.pi', 'agent', 'mcp.json')],
};
const PROJECT: Record<McpAgentId, (home: string, worktree: string) => Place[]> = {
  claude: (h, w) => [place('json', ['projects', w, 'mcpServers'], h, '.claude.json'), place('json', ['mcpServers'], w, '.mcp.json')],
  codex: (_h, w) => [place('toml', ['mcp_servers'], w, '.codex', 'config.toml')],
  opencode: (_h, w) => [...opencodeFiles(w, '.opencode'), ...opencodeFiles(w)],
  pi: (_h, w) => [place('json', ['mcpServers'], w, '.pi', 'mcp.json')],
};
const claudeSettings = (home: string): File => ({ path: path.join(home, '.claude', 'settings.json'), format: 'jsonc' });

const isServer = (v: unknown) => isObject(v) && (v.type === 'local' || v.type === 'remote');
/** The entries at a place. OpenCode keeps its 2.x map and a timeout beside its 1.x servers. */
function entriesAt(doc: Raw, p: Place): [string, unknown][] {
  const all = at(doc, p.base);
  if (all === undefined || (p.nested && isServer(all))) return [];
  if (!isObject(all)) throw new Refusal(`has something else where “${p.base[p.base.length - 1]}” should be`);
  const flat = p.base.length === 1 && p.base[0] === 'mcp';
  return Object.entries(all).filter(([k, v]) => !flat || (isServer(v) || ((k !== 'servers' && k !== 'timeout') && !(isObject(v) && v.type === undefined && 'enabled' in v))));
}

/** The scripts Strado registers by itself (claudeMcp.ts, agentSpawn.ts), whatever the entry is called. */
const isStrados = (raw: unknown) => isObject(raw) && [raw.args, raw.command].flat().some((a) => typeof a === 'string' && /^(strado-mcp\.[mc]js|preview-mcp\.cjs)$/.test(path.basename(a)));

// Keyed per run, so a listing gives nothing to test guesses at a secret against.
const REV_KEY = crypto.randomBytes(32);
const revOf = (raw: Raw) => {
  const { enabled: _e, disabled: _d, ...rest } = raw;
  return crypto.createHmac('sha256', REV_KEY).update(JSON.stringify(rest)).digest('base64url').slice(0, 22);
};

const denials = (settings: Raw): unknown[] => (Array.isArray(settings.deniedMcpServers) ? settings.deniedMcpServers : []);
const denies = (name: string) => (d: unknown) => isObject(d) && d.serverName === name;

type Hit = { place: Place; raw: unknown };
type Personal = { hits: Map<string, Hit[]>; places: Place[]; denied: unknown[]; problem?: string };

async function readPersonal(agent: McpAgentId, home: string): Promise<Personal> {
  const places = PERSONAL[agent](home);
  const out: Personal = { hits: new Map(), places, denied: [] };
  let file = places[0]!.file;
  try {
    for (const p of places) {
      file = p.file;
      for (const [name, raw] of entriesAt(await readDoc(file), p)) if (!isStrados(raw)) out.hits.set(name, [...(out.hits.get(name) ?? []), { place: p, raw }]);
    }
    if (agent === 'claude') { file = claudeSettings(home); out.denied = denials(await readDoc(file)); }
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    out.problem = `${tilde(home, file.path)} ${err.message}.`;
  }
  return out;
}

const twice = (home: string, hits: Hit[]) => {
  const files = [...new Set(hits.map((h) => tilde(home, h.place.file.path)))];
  return `It is set twice, in ${files.join(' and ')}. Keep one of them first.`;
};
const reason = (err: unknown): string => { if (err instanceof Refusal) return err.message; throw err; };
const tryRead = <T>(read: () => T): T | null => { try { return read(); } catch (err) { reason(err); return null; } };

function describe(agent: McpAgentId, raw: unknown, on: boolean): McpAgentUse & { spec?: Spec } {
  const spec = tryRead(() => decode(agent, raw));
  if (!spec || !isObject(raw)) return { id: agent, state: on ? 'on' : 'off', note: 'It is written in a way Strado doesn’t understand.' };
  const extras = extrasOf(agent, raw);
  return { id: agent, state: on ? 'on' : 'off', settings: showSpec(spec), ...(extras.length ? { extras } : {}), rev: revOf(raw), spec };
}
/** Marks the agents that differ from the first one that has it. */
function compare(uses: (McpAgentUse & { spec?: Spec })[]): McpAgentUse[] {
  const first = uses.find((u) => u.spec)?.spec;
  return uses.map(({ spec, ...u }) => (first && spec && !sameSpec(first, spec) ? { ...u, different: true as const } : u));
}

const STRADO = 'Strado adds it by itself to the agent tabs it opens, so they can use the app.';
function stradoServer(): McpServer {
  const settings = showSpec(decode('claude', claudeMcpEntry()));
  return {
    id: 'strado', name: 'strado', source: 'strado', locked: STRADO,
    agents: MCP_AGENTS.map((id) => (id === 'pi' ? { id, state: 'absent', fixed: 'Strado doesn’t connect it in Pi.' } : { id, state: 'on', fixed: STRADO, settings })),
  };
}

/** The files a project has, all locked: they are usually committed. */
async function projectServers(home: string, worktree: string, problems: string[], notes: Map<string, string>): Promise<McpServer[]> {
  const from = path.basename(worktree);
  const found = new Map<string, Map<McpAgentId, McpAgentUse & { spec?: Spec }>>();
  const doc = async (file: File): Promise<Raw> => { try { return await readDoc(file); } catch (err) { problems.push(`${tilde(home, file.path)} ${reason(err)}.`); return {}; } };
  const mine = at(await readDoc(PERSONAL.claude(home)[0]!.file).catch(() => ({})), ['projects', worktree]);
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const settings = await Promise.all([claudeSettings(home).path, path.join(worktree, '.claude/settings.json'), path.join(worktree, '.claude/settings.local.json')]
    .map((p) => readDoc({ path: p, format: 'jsonc' }).catch(() => ({} as Raw))));
  const rejected = [...names(isObject(mine) ? mine.disabledMcpjsonServers : []), ...settings.flatMap((s) => names(s.disabledMcpjsonServers))];
  const disabled = names(isObject(mine) ? mine.disabledMcpServers : []);
  for (const n of disabled) notes.set(`claude ${n}`, 'Turned off in this project, from Claude’s /mcp.');
  const seen = new Set<string>();
  for (const agent of MCP_AGENTS) {
    for (const p of PROJECT[agent](home, worktree)) {
      // Claude's own file is reported with the personal servers.
      const root = p.file.path === PERSONAL.claude(home)[0]!.file.path ? await readDoc(p.file).catch(() => ({} as Raw)) : seen.has(p.file.path) ? await readDoc(p.file).catch(() => ({} as Raw)) : await doc(p.file);
      seen.add(p.file.path);
      let entries: [string, unknown][] = [];
      try { entries = entriesAt(root, p); } catch (err) { problems.push(`${tilde(home, p.file.path)} ${reason(err)}.`); }
      for (const [name, raw] of entries) {
        if (isStrados(raw)) continue;
        // Codex and Pi let a project change one setting of a personal server.
        if (isObject(raw) && raw.command === undefined && raw.url === undefined && raw.type === undefined) {
          if (raw.enabled === false) notes.set(`${agent} ${name}`, `Turned off in this project, by ${path.relative(worktree, p.file.path)}.`);
          continue;
        }
        const on = isObject(raw) && isOn(raw) && !(agent === 'claude' && (disabled.includes(name) || settings.some((s) => denials(s).some(denies(name))) || (p.base[0] === 'mcpServers' && rejected.includes(name))));
        const uses = found.get(name) ?? new Map();
        found.set(name, uses);
        // Claude's local entry comes before .mcp.json; for the others a later file wins.
        if (agent !== 'claude' || !uses.has(agent)) uses.set(agent, describe(agent, raw, on));
      }
    }
  }
  const locked = 'It is set in this project’s own files, which are shared with everyone on the project. Change it there.';
  return [...found].map(([name, uses]) => ({
    id: `project:${name}`, name, source: 'project', from, locked,
    agents: compare(MCP_AGENTS.map((id) => { const u = uses.get(id); return u ? { ...u, rev: undefined, fixed: locked } : { id, state: 'absent' as const, fixed: locked }; })).map(({ rev: _r, ...u }) => u),
  }));
}

/** A plugin's servers: its .mcp.json, and what its manifest says (a map, or files with one). */
async function pluginEntries(dir: string, manifest: string): Promise<[string, unknown][]> {
  const maps: unknown[] = [];
  const read = async (file: string) => { const doc = await readDoc({ path: file, format: 'jsonc' }); maps.push(doc.mcpServers ?? doc); };
  await read(path.join(dir, '.mcp.json'));
  const listed = (await readDoc({ path: path.join(dir, manifest), format: 'jsonc' })).mcpServers;
  for (const m of [listed].flat()) {
    if (isObject(m)) maps.push(m);
    else if (typeof m === 'string') {
      const file = path.resolve(dir, m);
      if (file.startsWith(dir + path.sep)) await read(file);
    }
  }
  return [...new Map(maps.filter(isObject).flatMap((m) => Object.entries(m))).entries()].filter(([, v]) => isObject(v));
}
async function pluginServers(home: string, worktree: string | undefined, problems: string[]): Promise<McpServer[]> {
  const out: McpServer[] = [];
  const add = async (agent: McpAgentId, id: string, dir: string, manifest: string, enabled: boolean, off: (name: string) => boolean) => {
    const from = id.split('@')[0]!;
    try {
      for (const [name, raw] of await pluginEntries(dir, manifest)) {
        const locked = `It comes with the ${from} plugin for ${LABELS[agent]}, and goes when the plugin does.`;
        const { spec: _s, rev: _r, ...use } = describe(agent, raw, enabled && isOn(raw as Raw) && !off(name));
        out.push({ id: `plugin:${agent}:${id}:${name}`, name, source: 'plugin', from, locked,
          agents: MCP_AGENTS.map((a) => (a === agent ? { ...use, fixed: locked } : { id: a, state: 'absent', fixed: locked })) });
      }
    } catch (err) { problems.push(`The ${from} plugin’s list of servers ${reason(err)}.`); }
  };
  const quiet = (file: File) => readDoc(file).catch(() => ({} as Raw));

  const settings = await quiet(claudeSettings(home));
  const main = worktree && await mainCheckout(worktree);
  // Closest file last: it has the last word on what is on.
  const nearer = await Promise.all((worktree ? [`${worktree}/.claude/settings.json`, `${main}/.claude/settings.local.json`, `${worktree}/.claude/settings.local.json`] : [])
    .map((p) => quiet({ path: path.normalize(p), format: 'jsonc' })));
  const switches: Raw = Object.assign({}, ...[settings, ...nearer].map((s) => (isObject(s.enabledPlugins) ? s.enabledPlugins : {})));
  const installed = (await quiet({ path: path.join(home, '.claude/plugins/installed_plugins.json'), format: 'json' })).plugins;
  for (const [id, installs] of isObject(installed) ? Object.entries(installed) : []) {
    // An install for one project is no install anywhere else; there, it comes first.
    const here = [installs].flat().filter(isObject).filter((i) => !i.projectPath || (worktree && (i.projectPath === worktree || i.projectPath === main)));
    const dir = (here.find((i) => i.projectPath) ?? here[0])?.installPath;
    const enabled = switches[id] === true;
    if (typeof dir === 'string') await add('claude', id, dir, '.claude-plugin/plugin.json', enabled, (n) => denials(settings).some(denies(`plugin:${id.split('@')[0]}:${n}`)));
  }
  const config = await quiet(PERSONAL.codex(home)[0]!.file);
  for (const [id, set] of isObject(config.plugins) ? Object.entries(config.plugins) : []) {
    const cut = id.lastIndexOf('@');
    const root = path.join(home, '.codex/plugins/cache', id.slice(cut + 1), id.slice(0, cut));
    if (cut < 1 || !root.startsWith(path.join(home, '.codex/plugins/cache') + path.sep)) continue;
    // Old versions can stay in the cache.
    const version = activeVersion((await fsp.readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name));
    const dir = version && path.join(root, version);
    if (dir) await add('codex', id, dir, '.codex-plugin/plugin.json', isObject(set) && set.enabled !== false, (n) => at(set, ['mcp_servers', n, 'enabled']) === false);
  }
  return out;
}

export async function listMcp({ home, worktree }: McpCtx, installed: (id: McpAgentId) => boolean): Promise<McpList> {
  const personal = Object.fromEntries(await Promise.all(MCP_AGENTS.map(async (id) => [id, await readPersonal(id, home)]))) as Record<McpAgentId, Personal>;
  const problems: string[] = [];
  const notes = new Map<string, string>();
  const project = worktree ? await projectServers(home, worktree, problems, notes) : [];
  const plugins = await pluginServers(home, worktree, problems);

  const names = [...new Set(MCP_AGENTS.flatMap((id) => [...personal[id].hits.keys()]))];
  const yours = names.map((name): McpServer => {
    const uses = MCP_AGENTS.map((id): McpAgentUse & { spec?: Spec } => {
      const { hits, denied, problem } = personal[id];
      if (problem) return { id, state: 'unknown', fixed: problem };
      const all = hits.get(name);
      if (!all) return { id, state: 'absent' };
      const last = all[all.length - 1]!;
      const use = describe(id, last.raw, id === 'claude' ? !denied.some(denies(name)) : isObject(last.raw) && isOn(last.raw));
      const note = notes.get(`${id} ${name}`) ?? use.note;
      return { ...use, ...(note ? { note } : {}), ...(all.length > 1 ? { fixed: twice(home, all) } : {}) };
    });
    const first = uses.find((u) => u.spec)?.spec;
    const agents = compare(uses).map((u) => {
      if (u.state !== 'absent') return u;
      const no = nameProblem(u.id, name) ?? (first ? tryReason(() => encode(u.id, first)) : 'Its settings can’t be read, so they can’t be copied.');
      return no ? { ...u, fixed: no } : u;
    });
    return { id: `yours:${name}`, name, source: 'yours', agents };
  });
  const agents = MCP_AGENTS.map((id): McpAgent => {
    const file = personal[id].places.find((p) => [...personal[id].hits.values()].flat().some((h) => h.place.file.path === p.file.path)) ?? personal[id].places[0]!;
    return { id, label: LABELS[id], installed: installed(id), file: tilde(home, file.file.path), ...(personal[id].problem ? { problem: personal[id].problem } : {}) };
  });
  const byName = (a: McpServer, b: McpServer) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  return { agents, servers: [...yours.sort(byName), ...project.sort(byName), ...plugins.sort(byName), stradoServer()], problems: [...new Set(problems)] };
}
const tryReason = (run: () => unknown): string | null => { try { run(); return null; } catch (err) { return reason(err); } };

// ---- What the person asked for, turned into settings ----

const invalid = (message: string) => new AppError('VALIDATION', message);

function given(g: McpGiven, spot: Spot, kept: (at: string) => Val | undefined): Val {
  if ('keep' in g) {
    const v = kept(g.keep);
    if (!v) throw invalid('One of the values to leave as is isn’t there any more. Open the server again.');
    return v;
  }
  // The dots shown for a hidden value must never end up in a file.
  if (g.text.includes(MASK.slice(1))) throw invalid('A hidden value can’t be typed as dots. Leave it as is, or type the whole new value.');
  // eslint-disable-next-line no-control-regex
  if (/[\0-\x08\x0b-\x1f\x7f\ud800-\udfff]/.test(g.text.replace(/[\ud800-\udbff][\udc00-\udfff]/g, '')) || (spot === 'text' && /[\n\r]/.test(g.text))) throw invalid('One of the values has characters that can’t be used, like a line break.');
  return readVal('claude', g.text, spot);
}
function named(all: McpNamed[], what: 'variable' | 'header', kept: Record<string, Val>): Record<string, Val> {
  const out: Record<string, Val> = {};
  for (const { name, value } of all) {
    const known = Object.hasOwn(kept, name);
    if (!known && !(what === 'variable' ? /^[A-Za-z_][A-Za-z0-9_]*$/ : /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/).test(name)) throw invalid(`“${name.slice(0, 60)}” can’t be the name of a ${what}.`);
    if (Object.keys(out).some((k) => (what === 'header' ? k.toLowerCase() === name.toLowerCase() : k === name)) || name === '__proto__') throw invalid(`There are two ${what}s called ${name}.`);
    const v = given(value, 'value', (k) => (Object.hasOwn(kept, k) ? kept[k] : undefined));
    if (what === 'header' && Array.isArray(v) && v.some((p) => typeof p === 'string' && /[\r\n]/.test(p))) throw invalid(`The ${name} header can’t have a line break.`);
    out[name] = v;
  }
  return out;
}
const literal = (v: Val) => (Array.isArray(v) && v.every((p) => typeof p === 'string') ? v.join('') : null);

function toSpec(s: McpGivenSettings, was?: Spec): Spec {
  if (s.kind === 'local') {
    const old = was?.kind === 'local' ? was : null;
    // Text that is still what was shown is that value, not a new one: an agent
    // that has no references would otherwise get `${X}` turned into one.
    const text = (g: McpGiven, olds: Val[], shown: McpText[], kept: (at: string) => Val | undefined) => {
      const n = 'text' in g ? shown.findIndex((t) => !t.hidden && t.text === g.text) : -1;
      return n >= 0 ? olds[n]! : given(g, 'text', kept);
    };
    const command = text(s.command, old ? [old.command] : [], old ? [showText(old.command)] : [], (k) => (k === 'command' ? old?.command : undefined));
    const args = s.args.map((a) => text(a, old?.args ?? [], old ? showArgs(old.args) : [], (k) => (/^\d{1,4}$/.test(k) ? old?.args[Number(k)] : undefined)));
    const cwd = s.cwd ? { cwd: text(s.cwd, old?.cwd ? [old.cwd] : [], old?.cwd ? [showText(old.cwd)] : [], (k) => (k === 'cwd' ? old?.cwd : undefined)) } : {};
    const cmd = literal(command);
    if (cmd !== null && !cmd.trim()) throw invalid('It needs a command.');
    if (cmd !== null && /\s/.test(cmd) && !/[\\/]/.test(cmd)) throw invalid('The command is one program. Put what follows it in the arguments.');
    return { kind: 'local', command, args, env: named(s.env, 'variable', old?.env ?? {}), ...cwd };
  }
  const old = was?.kind === 'remote' ? was : null;
  const shown = old && showUrl(old.url);
  const url = shown && !shown.hidden && 'text' in s.url && s.url.text === shown.text ? old.url : given(s.url, 'text', (k) => (k === 'url' ? old?.url : undefined));
  // A reference can stand for any part of it, so only the rest is checked.
  const text = Array.isArray(url) ? url.map((p, n) => (typeof p === 'string' ? p : n === 0 ? 'https://x' : '1')).join('') : 'https://x';
  const protocols = s.transport === 'ws' ? ['ws:', 'wss:'] : ['http:', 'https:'];
  if (!URL.canParse(text) || !protocols.includes(new URL(text).protocol)) throw invalid(`The address must start with ${protocols.map((p) => `${p}//`).reverse().join(' or ')}`);
  return { kind: 'remote', transport: s.transport, url, headers: named(s.headers, 'header', old?.headers ?? {}) };
}

// ---- Changes ----

/** Changes one personal entry of one agent. `change` gets the entry as it is under the lock (undefined: none). */
async function changeEntry(agent: McpAgentId, name: string, home: string, change: (raw: unknown, nested: boolean) => Raw | undefined): Promise<void> {
  const now = await readPersonal(agent, home);
  if (now.problem) throw new Refusal(now.problem);
  const hits = now.hits.get(name) ?? [];
  if (hits.length > 1) throw new Refusal(twice(home, hits));
  let target = hits[0]?.place;
  if (!target) {
    // The last file that exists wins in OpenCode; in it, the shape already in use.
    const there: Place[] = [];
    for (const p of now.places) if (await fsp.stat(p.file.path).catch(() => null)) there.push(p);
    const { path: chosen } = (there.at(-1) ?? now.places[0]!).file;
    const shapes = now.places.filter((p) => p.file.path === chosen);
    const nested = shapes.find((p) => p.nested);
    const map = nested && at(await readDoc(nested.file), nested.base);
    target = isObject(map) && !isServer(map) ? nested! : shapes[0]!;
  }
  const { file, base, nested } = target;
  await editDoc(file, home, (text) => {
    const raw = at(parseDoc(file.format, text), [...base, name]);
    if (raw !== undefined && isStrados(raw)) throw new Refusal('Strado’s own entry can’t be changed.');
    return setEntry(file.format, text, [...base, name], change(raw, nested));
  });
}

/** Claude's switch: the name in settings.json's deniedMcpServers. */
async function deny(home: string, name: string, on: boolean): Promise<void> {
  const file = claudeSettings(home);
  if (!on && !denials(await readDoc(file).catch((err) => { throw new Refusal(`${tilde(home, file.path)} ${reason(err)}.`); })).some(denies(name))) return;
  await editDoc(file, home, (text) => {
    const before = parseDoc(file.format, text);
    const all = before.deniedMcpServers;
    if (all !== undefined && !Array.isArray(all)) throw new Refusal('has something else where “deniedMcpServers” should be');
    const list: unknown[] = all ?? [];
    if (on === list.some(denies(name))) return text ?? '';
    const next = on ? [...list, { serverName: name }] : list.filter((d) => !denies(name)(d));
    if (!list.length || !next.length) return setEntry(file.format, text, ['deniedMcpServers'], next.length ? next : undefined);
    // One item at a time, so the others keep their comments.
    let out = text!;
    if (on) out = setJson(out, ['deniedMcpServers', list.length], { serverName: name });
    else for (let n = list.length - 1; n >= 0; n--) if (denies(name)(list[n])) out = setJson(out, ['deniedMcpServers', n], undefined);
    if (!equal(parseDoc(file.format, out), { ...before, deniedMcpServers: next })) throw new Refusal('can’t be changed safely. Change it in the file');
    return out;
  });
}

/** Each agent by itself, one after the other: one failing never hides or stops the rest. */
async function each(agents: McpAgentId[], run: (id: McpAgentId) => Promise<string | void>): Promise<McpChange> {
  const results: McpResult[] = [];
  for (const agent of MCP_AGENTS.filter((id) => agents.includes(id))) {
    try {
      const note = await run(agent);
      results.push({ agent, ok: true, ...(note ? { note } : {}) });
    } catch (err) {
      results.push({ agent, ok: false, error: err instanceof Refusal || err instanceof AppError ? err.message : 'Something went wrong in Strado.' });
    }
  }
  return { results };
}

const uncopied = (agent: McpAgentId, extras: string[]) => (extras.length ? `Not copied, since each agent has its own: ${extras.join(', ')}. Set them in ${LABELS[agent]} if you need them.` : undefined);

async function add(id: McpAgentId, name: string, spec: Spec, home: string): Promise<void> {
  const no = nameProblem(id, name);
  if (no) throw new Refusal(no);
  if (id === 'pi') {
    const twin = [...(await readPersonal('pi', home)).hits.keys()].find((n) => n !== name && n.replace(/-/g, '_') === name.replace(/-/g, '_'));
    if (twin) throw new Refusal(`Pi treats “${twin}” and “${name}” as the same name.`);
  }
  const raw = encode(id, spec);
  await changeEntry(id, name, home, (there) => { if (there !== undefined) throw new Refusal(`${LABELS[id]} already has a server called ${name}.`); return raw; });
  // A switch left off by an earlier server with this name.
  if (id === 'claude') await deny(home, name, false);
}

export async function createMcp({ home }: McpCtx, body: NewMcpServer): Promise<McpChange> {
  const { name } = body;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw invalid('A name can have letters, digits, hyphens and underscores, up to 64.');
  if (/^strado(-preview)?$/i.test(name) || name === '__proto__') throw invalid(`The name “${name}” is taken by Strado.`);
  if (!body.agents.length) throw invalid('Choose at least one agent.');
  const spec = toSpec(body.settings);
  for (const id of MCP_AGENTS) if ((await readPersonal(id, home)).hits.has(name)) throw invalid(`You already have a server called ${name}, in ${LABELS[id]}. Change that one, or use another name.`);
  return each(body.agents, (id) => add(id, name, spec, home));
}

/** An agent's copy, decoded, for keeping or copying its values. */
async function copyOf(id: McpAgentId, name: string, home: string): Promise<{ raw: Raw; spec: Spec }> {
  const { hits, problem } = await readPersonal(id, home);
  if (problem) throw invalid(problem);
  const raw = hits.get(name)?.at(-1)?.raw;
  if (!isObject(raw)) throw new AppError('NOT_FOUND', `${LABELS[id]} has no server called ${name} any more.`);
  try { return { raw, spec: decode(id, raw) }; } catch (err) { throw invalid(reason(err)); }
}

export async function editMcp({ home }: McpCtx, name: string, body: McpEdit): Promise<McpChange> {
  const source = await copyOf(body.from, name, home);
  const rev = body.agents.find((a) => a.id === body.from)?.rev;
  if (rev === undefined) throw invalid('The copy you opened has to be one of those you change.');
  if (rev !== revOf(source.raw)) throw invalid(`It changed in ${LABELS[body.from]} since you opened it. Open it again.`);
  const spec = toSpec(body.settings, source.spec);
  return each(body.agents.map((a) => a.id), (id) => changeEntry(id, name, home, (raw) => {
    if (!isObject(raw)) throw new Refusal(`${LABELS[id]} doesn’t have it any more.`);
    if (revOf(raw) !== body.agents.find((a) => a.id === id)!.rev) throw new Refusal(`It changed in ${LABELS[id]} since you opened it. Open it again.`);
    return revise(id, raw, spec);
  }));
}

/** On where it isn't yet copies it, real values included, from `from` (which only matters when the copies differ). */
export async function switchMcp({ home }: McpCtx, name: string, id: McpAgentId, on: boolean, from?: McpAgentId): Promise<McpChange> {
  const now = await readPersonal(id, home);
  if (now.hits.has(name) || now.problem) {
    return each([id], async () => {
      if (now.problem) throw new Refusal(now.problem);
      if (id === 'claude') return deny(home, name, !on);
      return changeEntry(id, name, home, (raw, nested) => { if (!isObject(raw)) throw new Refusal(`${LABELS[id]} doesn’t have it any more.`); return turn(raw, on, nested); });
    });
  }
  if (!on) return { results: [{ agent: id, ok: true }] };
  const copies: { id: McpAgentId; spec: Spec; raw: Raw }[] = [];
  for (const a of MCP_AGENTS) {
    const { hits, problem } = await readPersonal(a, home);
    if (!problem && hits.has(name) && (!from || a === from)) copies.push({ id: a, ...(await copyOf(a, name, home)) });
  }
  const first = copies[0];
  if (!first) throw new AppError('NOT_FOUND', `There is no server called ${name} any more.`);
  if (copies.some((c) => !sameSpec(c.spec, first.spec))) throw invalid('Its settings differ between agents. Choose which ones to copy.');
  return each([id], async () => { await add(id, name, first.spec, home); return uncopied(id, extrasOf(first.id, first.raw)); });
}

export async function removeMcp({ home }: McpCtx, name: string, agents: McpAgentId[]): Promise<McpChange> {
  return each(agents, async (id) => {
    await changeEntry(id, name, home, () => undefined);
    // Its switch goes with it, or a server added later by this name would start off.
    if (id === 'claude') await deny(home, name, false);
  });
}
