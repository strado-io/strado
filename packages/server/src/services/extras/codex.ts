// Codex, checked against 0.179.0 by asking `codex app-server` (hooks/list,
// skills/list) and `codex mcp list` about made-up homes, and its hooks docs:
// - hooks: hooks.json and [hooks] in config.toml, both read, in ~/.codex and in
//   a project's .codex. A project's count only once it is trusted
//   ([projects."…"] trust_level), and a linked worktree uses its main checkout's.
// - [hooks.state."<source>:<event>:<group>:<index>"] holds what was decided in
//   /hooks: `enabled = false`, and `trusted_hash`, without which Codex skips it
//   (codexTrust.ts). Strado only ever reads that record.
// - prompt and agent hooks are skipped. `notify` is the older end-of-turn program.
// - plugins: [plugins."name@market"], on unless `enabled = false`, a trusted
//   project's config.toml winning. The folder is plugins/cache/<market>/<name>/
//   with "local" or else the highest version. No table: not loaded.
// - manifest: .codex-plugin/, else .claude-plugin/, plugin.json. What it names
//   for skills, hooks and mcpServers replaces skills/, hooks/hooks.json and
//   .mcp.json. A hooks.json at the plugin's root is not read.
// Not shown: /etc/codex and managed requirements, which are not the person's.
import path from 'node:path';
import type { AgentHook, AgentPlugin, ExtrasList } from './types.js';
import { declared, readHooks, toHook, type RawHook } from './hooks.js';
import { APPROVE, approved, record, sourcesOf } from './codexTrust.js';
import { countMcp, countSkills, paths } from './bundle.js';
import { isObj, list, mainCheckout, obj, own, str, type Obj, type Reader } from './read.js';

/** Plugins picked on the ChatGPT account; whether they are on is only known there. */
const ACCOUNT_MARKET = 'openai-curated-remote';
const runs = (h: RawHook) => /^[A-Z]/.test(h.event) && (h.type === 'command' || h.type === 'mcp_tool');

function newest(versions: string[]): string | undefined {
  if (versions.includes('local')) return 'local';
  return [...versions].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
}

export async function codexExtras(r: Reader, worktree?: string): Promise<Pick<ExtrasList, 'hooks' | 'plugins'>> {
  const root = path.join(r.home, '.codex');
  const config = (await r.toml(path.join(root, 'config.toml'))) ?? {};
  const state = obj(obj(config.hooks).state);
  const hooks: AgentHook[] = [];
  let unapproved = 0;
  /** `sources`: what Codex may call the place in [hooks.state]; a linked ~/.codex has two paths. */
  const add = (raws: RawHook[], sources: string[], at: { owner: AgentHook['owner']; file: string; from?: string }, mine = false) => {
    for (const raw of raws) {
      if (!runs(raw)) continue;
      const decided = record(state, sources, raw.event, raw.group, raw.index) ?? {};
      if (decided.enabled === false) continue;
      // OpenAI's own bundles carry no such record, so nothing is said about a plugin's.
      const waiting = at.owner !== 'plugin' && !approved(raw, decided);
      if (waiting) unapproved++;
      hooks.push({ ...toHook(raw, { agent: 'codex', ...at }, mine), ...(waiting ? { waiting: APPROVE } : {}) });
    }
  };
  const addLayer = async (dir: string, settings: Obj, owner: AgentHook['owner']) => {
    const file = path.join(dir, 'hooks.json');
    add(readHooks((await r.json(file))?.hooks), await sourcesOf(file), { owner, file }, owner === 'you');
    const toml = path.join(dir, 'config.toml');
    add(readHooks(settings.hooks), await sourcesOf(toml), { owner, file: toml }, owner === 'you');
  };

  await addLayer(root, config, 'you');
  const notify = paths(config.notify).join(' ');
  if (notify) hooks.push(toHook({ event: 'notify', group: 0, index: 0, type: 'command', command: notify }, { agent: 'codex', owner: 'you', file: path.join(root, 'config.toml') }));

  const wanted: Obj = Object.create(null) as Obj;
  Object.assign(wanted, obj(config.plugins));
  let features = obj(config.features);
  /** Set by the project, which wins over the person's own file. */
  const inProject = new Set<string>();
  if (worktree && worktree !== r.home) {
    const main = await mainCheckout(worktree);
    const level = (p: string) => str(obj(own(obj(config.projects), p)).trust_level);
    const dir = path.join(main, '.codex');
    if ((level(worktree) ?? level(main)) === 'trusted') {
      await addLayer(dir, (await r.toml(path.join(dir, 'config.toml'))) ?? {}, 'project');
      const here = (await r.toml(path.join(worktree, '.codex', 'config.toml'))) ?? {};
      for (const [id, p] of Object.entries(obj(here.plugins))) { inProject.add(id); wanted[id] = { ...obj(wanted[id]), ...obj(p) }; }
      features = { ...features, ...obj(here.features) };
    } else if (await r.isDir(dir)) {
      r.problems.add("Codex doesn't trust this project yet, so it skips the project's own hooks and plugin choices. They aren't shown.");
    }
  }

  const plugins: AgentPlugin[] = [];
  for (const [id, table] of Object.entries(wanted)) {
    const cut = id.lastIndexOf('@');
    if (cut < 1 || !isObj(table) || /[\\/]/.test(id)) continue;
    const [name, market] = [id.slice(0, cut), id.slice(cut + 1)];
    const cache = path.join(root, 'plugins', 'cache', market, name);
    const version = newest((await r.dir(cache)).filter((e) => e.dir).map((e) => e.name));
    if (!version) { r.problems.add(`The Codex plugin ${id} is in config.toml, but it isn't installed.`); continue; }
    const at = path.join(cache, version);
    let file = path.join(at, '.codex-plugin', 'plugin.json');
    if (!(await r.isFile(file))) file = path.join(at, '.claude-plugin', 'plugin.json');
    if (!(await r.isFile(file))) { r.problems.add(`The Codex plugin ${id} has no plugin.json, so Codex can't load it.`); continue; }
    const manifest = (await r.json(file)) ?? {};

    const bundled: { raws: RawHook[]; source: string; file: string }[] = [];
    let inline = 0;
    for (const from of manifest.hooks === undefined ? ['hooks/hooks.json'] : declared(manifest.hooks)) {
      if (typeof from !== 'string') { bundled.push({ raws: readHooks(isObj(from.hooks) ? from.hooks : from), source: `plugin.json#hooks[${inline++}]`, file }); continue; }
      const hookFile = await r.inside(at, from);
      if (hookFile) bundled.push({ raws: readHooks((await r.json(hookFile))?.hooks), source: path.relative(at, hookFile).split(path.sep).join('/'), file: hookFile });
    }
    const on = table.enabled !== false;
    plugins.push({
      id: `codex:${id}`, agent: 'codex',
      name: str(obj(manifest.interface).displayName) ?? name,
      description: str(obj(manifest.interface).shortDescription) ?? str(manifest.description) ?? '',
      version: str(manifest.version) ?? version,
      from: market, enabled: on,
      brings: {
        skills: await countSkills(r, at, manifest.skills === undefined ? ['skills'] : paths(manifest.skills), 5),
        hooks: bundled.reduce((n, b) => n + b.raws.filter(runs).length, 0),
        // Codex's plugin format has no commands: a `commands` folder is left over from another agent's.
        commands: 0,
        mcp: await countMcp(r, at, manifest.mcpServers === undefined ? ['.mcp.json'] : list(manifest.mcpServers)),
      },
      ...(inProject.has(id) ? {} : { canToggle: true as const, canRemove: true as const }),
    });
    if (on) for (const b of bundled) add(b.raws, [`${id}:${b.source}`], { owner: 'plugin', from: name, file: b.file });
  }

  const account = (await r.dir(path.join(root, 'plugins', 'cache', ACCOUNT_MARKET))).filter((e) => e.dir && !own(wanted, `${e.name}@${ACCOUNT_MARKET}`)).length;
  if (account) r.problems.add(`${account === 1 ? '1 Codex plugin comes' : `${account} Codex plugins come`} from your ChatGPT account. Codex doesn't keep on this machine whether they are on, so they aren't listed.`);
  if ((features.hooks ?? features.codex_hooks) === false) {
    const rest = hooks.filter((h) => h.event === 'notify');
    if (rest.length < hooks.length) r.problems.add("Codex's hooks are turned off in its config.toml, so they aren't shown.");
    return { hooks: rest, plugins };
  }
  if (unapproved) r.problems.add(`Codex skips ${unapproved === 1 ? '1 of its hooks' : `${unapproved} of its hooks`} until you approve ${unapproved === 1 ? 'it' : 'them'}. Type /hooks in Codex to look at ${unapproved === 1 ? 'it' : 'them'}.`);
  return { hooks, plugins };
}
