// Claude Code, checked against 2.1.355 (`claude plugin list --json`, the files
// on disk) and code.claude.com/docs (hooks, plugins/loading, manifest-reference):
// - hooks: ~/.claude/settings.json, <project>/.claude/settings.json and
//   settings.local.json; a linked worktree also gets its main checkout's
//   settings.local.json. `disableAllHooks` turns off all of them.
// - plugins: ~/.claude/plugins/installed_plugins.json says what is installed and
//   where; `enabledPlugins` in the settings files says what is on, the closest
//   file winning. One it doesn't name is off: installing writes the entry.
// - <name>@skills-dir (a plugin kept in a skills folder) and <name>@synced (from
//   the claude.ai account) load without an install record, and unnamed go by
//   their own `defaultEnabled`.
// Not shown: what Claude carries inside itself (@builtin), managed policy
// settings, and hooks in the frontmatter of a skill or agent.
import path from 'node:path';
import type { AgentHook, AgentPlugin, ExtrasList } from './types.js';
import { declared, readHooks, toHook, type RawHook } from './hooks.js';
import { countMarkdown, countMcp, countSkills, paths } from './bundle.js';
import { isObj, list, mainCheckout, obj, own, str, type Obj, type Reader } from './read.js';

/** `yours`: for every project, so it can be turned on and off here, or removed too. */
type Found = { id: string; root: string; version?: string; from?: string; description?: string; yours?: 'switch' | 'remove' };

async function pluginHooks(r: Reader, root: string, manifest: Obj): Promise<{ raw: RawHook; file: string }[]> {
  const out: { raw: RawHook; file: string }[] = [];
  const seen = new Set<string>();
  const manifestFile = path.join(root, '.claude-plugin', 'plugin.json');
  for (const from of ['hooks/hooks.json', ...declared(manifest.hooks)]) {
    if (typeof from !== 'string') { out.push(...readHooks(isObj(from.hooks) ? from.hooks : from).map((raw) => ({ raw, file: manifestFile }))); continue; }
    const file = await r.inside(root, from);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    out.push(...readHooks((await r.json(file))?.hooks).map((raw) => ({ raw, file })));
  }
  return out;
}

export async function claudeExtras(r: Reader, worktree?: string): Promise<Pick<ExtrasList, 'hooks' | 'plugins'>> {
  const root = path.join(r.home, '.claude');
  const main = worktree && (await mainCheckout(worktree));
  // Furthest first, so the closest file has the last word.
  const files = [
    { file: path.join(root, 'settings.json'), owner: 'you' as const },
    ...(worktree ? [
      { file: path.join(worktree, '.claude', 'settings.json'), owner: 'project' as const },
      ...(main !== worktree ? [{ file: path.join(main!, '.claude', 'settings.local.json'), owner: 'you' as const }] : []),
      { file: path.join(worktree, '.claude', 'settings.local.json'), owner: 'you' as const },
    ] : []),
  ].filter((f, i, all) => all.findIndex((x) => x.file === f.file) === i);

  const hooks: AgentHook[] = [];
  const enabled: Obj = Object.create(null) as Obj;
  let offIn: string | undefined;
  /** Decided in a file of the project, which wins over the person's own. */
  const inProject = new Set<string>();
  for (const { file, owner } of files) {
    const settings = await r.json(file);
    if (!settings) continue;
    Object.assign(enabled, obj(settings.enabledPlugins));
    if (file !== files[0]!.file) for (const id of Object.keys(obj(settings.enabledPlugins))) inProject.add(id);
    if (typeof settings.disableAllHooks === 'boolean') offIn = settings.disableAllHooks ? file : undefined;
    hooks.push(...readHooks(settings.hooks).map((raw) => toHook(raw, { agent: 'claude', owner, file }, file === files[0]!.file)));
  }

  const plugins: AgentPlugin[] = [];
  for (const p of await findPlugins(r, root, worktree, main)) {
    const name = p.id.slice(0, p.id.lastIndexOf('@'));
    const market = p.id.slice(p.id.lastIndexOf('@') + 1);
    const inFolder = await r.json(path.join(p.root, '.claude-plugin', 'plugin.json'));
    const entry = p.from ? undefined : await marketEntry(r, root, market, name);
    // Without a plugin.json, the marketplace's own entry is the manifest.
    const manifest = inFolder ?? entry ?? {};
    const setting = own(enabled, p.id);
    // An installed plugin needs its yes; one that loads by itself is on until told otherwise.
    const on = typeof setting === 'boolean' ? setting : p.from !== undefined && manifest.defaultEnabled !== false;
    const bundled = await pluginHooks(r, p.root, manifest);
    const hasSkills = await r.isDir(path.join(p.root, 'skills'));
    const skillDirs = [...(hasSkills ? ['skills'] : []), ...paths(manifest.skills)];
    plugins.push({
      id: `claude:${p.id}`, agent: 'claude',
      name: str(entry?.displayName) ?? str(manifest.displayName) ?? name,
      description: str(manifest.description) ?? str(entry?.description) ?? p.description ?? '',
      ...(p.version ?? str(manifest.version) ? { version: p.version ?? str(manifest.version) } : {}),
      from: p.from ?? market,
      enabled: on,
      brings: {
        skills: await countSkills(r, p.root, skillDirs.length ? skillDirs : ['.'], skillDirs.length ? 1 : 0),
        hooks: bundled.length,
        commands: manifest.commands === undefined ? await countMarkdown(r, p.root, ['commands'])
          : isObj(manifest.commands) ? Object.keys(manifest.commands).length : await countMarkdown(r, p.root, paths(manifest.commands)),
        mcp: await countMcp(r, p.root, ['.mcp.json', ...list(manifest.mcpServers)]),
      },
      ...(p.yours && !inProject.has(p.id) ? { canToggle: true as const } : {}),
      ...(p.yours === 'remove' ? { canRemove: true as const } : {}),
    });
    if (on) hooks.push(...bundled.map(({ raw, file }) => toHook(raw, { agent: 'claude', owner: 'plugin', from: name, file })));
  }
  if (offIn && hooks.length) {
    r.problems.add(`Claude's hooks are all turned off in ${r.show(offIn)} (disableAllHooks), so none are shown.`);
    return { hooks: [], plugins };
  }
  return { hooks, plugins };
}

async function findPlugins(r: Reader, root: string, worktree?: string, main?: string): Promise<Found[]> {
  const found = new Map<string, Found>();
  const add = (p: Found) => { if (!found.has(p.id)) found.set(p.id, p); };

  const installs = obj((await r.json(path.join(root, 'plugins', 'installed_plugins.json')))?.plugins);
  for (const [id, entries] of Object.entries(installs)) {
    if (id.lastIndexOf('@') < 1) continue;
    // Installed for one project only counts there. The project's own copy wins.
    const here = list(entries).filter(isObj).filter((e) => {
      const project = str(e.projectPath);
      return !project || (worktree && (project === worktree || project === main));
    }).sort((a, b) => Number(!!b.projectPath) - Number(!!a.projectPath))[0];
    const at = here && str(here.installPath);
    if (!at || !path.isAbsolute(at)) continue;
    if (!(await r.isDir(at))) { r.problems.add(`The Claude plugin ${id} is installed, but its folder is missing.`); continue; }
    add({ id, root: at, version: str(here.version), ...(!here.projectPath && (here.scope ?? 'user') === 'user' ? { yours: 'remove' as const } : {}) });
  }

  for (const dir of [path.join(root, 'skills'), ...(worktree ? [path.join(worktree, '.claude', 'skills')] : [])]) {
    for (const e of await r.dir(dir)) {
      const file = path.join(e.path, '.claude-plugin', 'plugin.json');
      if (!e.dir || !(await r.isFile(file))) continue;
      const name = str((await r.json(file))?.name);
      if (name) add({ id: `${name}@skills-dir`, root: e.path, from: 'skills folder', ...(dir === path.join(root, 'skills') ? { yours: 'switch' as const } : {}) });
    }
  }

  // One folder per claude.ai account, each with a manifest; a plugin's folder is named <name>~g<generation>.
  for (const account of await r.dir(path.join(root, 'plugins', 'synced'))) {
    if (!account.dir) continue;
    for (const p of list((await r.json(path.join(account.path, 'manifest.json')))?.plugins).filter(isObj)) {
      const name = str(p.name);
      const at = name && (await r.inside(account.path, typeof p.generation === 'number' ? `${name}~g${p.generation}` : name));
      if (at && (await r.isDir(at))) add({ id: `${name}@synced`, root: at, from: 'claude.ai', description: str(p.description), yours: 'switch' });
    }
  }
  return [...found.values()];
}

/** A plugin's line in its marketplace. Some plugins have no other description. */
async function marketEntry(r: Reader, root: string, market: string, name: string): Promise<Obj | undefined> {
  const known = await r.json(path.join(root, 'plugins', 'known_marketplaces.json'));
  const at = str(obj(own(known ?? {}, market)).installLocation);
  if (!at || !path.isAbsolute(at)) return undefined;
  const file = at.endsWith('.json') ? at : path.join(at, '.claude-plugin', 'marketplace.json');
  return list((await r.json(file))?.plugins).filter(isObj).find((p) => p.name === name);
}
