// Pi, checked against 1.9.1's docs (extensions, packages, settings) and source
// (core/package-manager.js, core/trust-manager.js):
// - extensions: every .ts/.js file, and every folder with an index or a
//   `pi.extensions` list, in ~/.pi/agent/extensions and <project>/.pi/extensions,
//   plus the paths in `extensions` in settings.json. There "-path" and "!glob"
//   turn one off and "+path" turns it back on.
// - packages in settings.json: npm in agent/npm/node_modules, git in
//   agent/git/<host>/<path>, or a local folder.
// - a project's own load only once it is trusted: the nearest folder in
//   ~/.pi/agent/trust.json, or `defaultProjectTrust: "always"`.
// Extensions are programs that pick their events as they run, so they are
// plugins here and never hooks. Strado's own is passed on the command line
// (`pi -e`), so no file lists it; the one that runs the hooks added in Strado
// (hookPlugin.ts) shows as those hooks.
import path from 'node:path';
import type { AgentPlugin, ExtrasList } from './types.js';
import { maskSecrets } from './mask.js';
import { countMarkdown, countSkills, paths } from './bundle.js';
import { isObj, list, obj, own, str, type Obj, type Reader } from './read.js';
import { isHookPlugin, pluginHooks } from './hookPlugin.js';
import { packageInfo, splitPackage } from './opencode.js';

const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*{2,}\/?|\*|\?/g, (m) => (m === '*' ? '[^/]*' : m === '?' ? '[^/]' : '.*'))}$`);

/** Where a package's source puts it, and what to call where it came from. */
function locate(source: string, base: string, home: string): { at: string; from: string; name: string } | undefined {
  if (source.startsWith('npm:')) {
    const { name } = splitPackage(source.slice(4));
    return { at: path.join(base, 'npm', 'node_modules', name), from: 'npm', name };
  }
  const git = /^(?:git:)?(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?([\w.-]+\.[a-z]{2,})[:/]([^@#\s]+)/i.exec(source);
  if (git && (/^(?:git:|[a-z+]+:\/\/)/.test(source))) {
    const repo = git[2]!.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
    return { at: path.join(base, 'git', git[1]!, repo), from: git[1]!, name: repo };
  }
  if (/^[a-z]+:/i.test(source)) return undefined;
  const at = path.resolve(base, source.replace(/^~(?=$|\/)/, home));
  return { at, from: 'local folder', name: path.basename(at) };
}

/** An entry that loads nothing, which is how a package is turned off. */
export const ALL_OFF = { extensions: [], skills: [], prompts: [], themes: [] };
const KINDS = Object.keys(ALL_OFF);
const isOff = (p: unknown) => isObj(p) && KINDS.every((k) => Array.isArray(p[k]) && (p[k] as unknown[]).length === 0);

/** One of `packages` in a settings.json kept in `base`. The key is the same for every version of it. */
export function packagePlace(p: unknown, base: string, home: string): { key: string; source: string; at: string; from: string; name: string } | undefined {
  const source = str(isObj(p) ? p.source : p);
  const place = source ? locate(source, base, home) : undefined;
  return source && place ? { ...place, source, key: place.from === 'local folder' ? place.at : `${place.from}:${place.name}` } : undefined;
}

async function brings(r: Reader, at: string, filter: Obj): Promise<AgentPlugin['brings']> {
  const pi = obj((await r.json(path.join(at, 'package.json')))?.pi);
  // A list with patterns is counted from the folder each one starts in.
  const where = (kind: string) => (isObj(pi) && ['extensions', 'skills', 'prompts', 'themes'].some((k) => k in pi)
    ? paths(pi[kind]).filter((p) => !/^[!+-]/.test(p)).map((p) => p.replace(/\/?[^/]*[*?].*$/, '') || '.') : [kind]);
  const none = (kind: string) => Array.isArray(filter[kind]) && (filter[kind] as unknown[]).length === 0;
  return {
    skills: none('skills') ? 0 : await countSkills(r, at, where('skills'), 3),
    hooks: 0,
    // Prompt templates are Pi's slash commands.
    commands: none('prompts') ? 0 : await countMarkdown(r, at, where('prompts')),
    mcp: 0,
  };
}

export async function piExtras(r: Reader, worktree?: string): Promise<Pick<ExtrasList, 'hooks' | 'plugins'>> {
  const root = path.join(r.home, '.pi', 'agent');
  const user = (await r.json(path.join(root, 'settings.json'))) ?? {};
  const layers = [{ base: root, settings: user }];
  if (worktree) {
    const base = path.join(worktree, '.pi');
    if (await r.isDir(base)) {
      const trust = (await r.json(path.join(root, 'trust.json'))) ?? {};
      let decided: unknown;
      for (let dir = worktree; typeof decided !== 'boolean'; dir = path.dirname(dir)) { decided = own(trust, dir); if (path.dirname(dir) === dir) break; }
      if (typeof decided === 'boolean' ? decided : user.defaultProjectTrust === 'always') layers.push({ base, settings: (await r.json(path.join(base, 'settings.json'))) ?? {} });
      else if ((await r.isDir(path.join(base, 'extensions'))) || (await r.isFile(path.join(base, 'settings.json')))) {
        r.problems.add("Pi doesn't trust this project yet, so it skips the project's own extensions. They aren't shown.");
      }
    }
  }

  const found = new Map<string, AgentPlugin>();
  const add = (key: string, p: Omit<AgentPlugin, 'id' | 'agent'>) => found.set(key, { id: `pi:${key}`, agent: 'pi', ...p });
  for (const { base, settings } of layers) {
    for (const p of list(settings.packages)) {
      const place = packagePlace(p, base, r.home);
      if (!place) continue;
      // The project's entry replaces the person's for the same package.
      const { key, source } = place;
      const enabled = !isOff(p);
      // The person's own choice of parts would be lost by turning it off and on.
      const may = base === root ? { canRemove: true as const, ...(!isObj(p) || (!enabled && Object.keys(p).length === KINDS.length + 1) ? { canToggle: true as const } : {}) } : {};
      if (await r.isFile(place.at)) { add(key, { name: path.basename(place.at), description: '', from: r.show(path.dirname(place.at)), enabled, brings: { skills: 0, hooks: 0, commands: 0, mcp: 0 }, ...may }); continue; }
      if (!(await r.isDir(place.at))) { r.problems.add(`The Pi package ${maskSecrets(source)} is in ${r.show(path.join(base, 'settings.json'))}, but it isn't installed.`); continue; }
      const { version, description } = await packageInfo(r, place.at);
      add(key, { name: place.name, description, ...(version ? { version } : {}), from: place.from, enabled, brings: await brings(r, place.at, isObj(p) && enabled ? p : {}), ...may });
    }

    const rules = paths(settings.extensions);
    const at = (p: string) => path.resolve(base, p.replace(/^~(?=$|\/)/, r.home));
    const on = (file: string) => {
      const same = (p: string) => at(p) === file || p === path.relative(base, file);
      let yes = !rules.some((x) => x.startsWith('!') && [path.relative(base, file), path.basename(file), file].some((f) => glob(x.slice(1).replace(/^\.\//, '')).test(f)));
      if (rules.some((x) => x.startsWith('+') && same(x.slice(1)))) yes = true;
      if (rules.some((x) => x.startsWith('-') && same(x.slice(1)))) yes = false;
      return yes;
    };
    const extension = async (file: string, dir: boolean) => {
      const from = r.show(path.dirname(file));
      if (!dir) { if (/\.[jt]s$/.test(file) && !file.endsWith('.d.ts')) add(file, { name: path.basename(file).replace(/\.[jt]s$/, ''), description: '', from, enabled: on(file), brings: { skills: 0, hooks: 0, commands: 0, mcp: 0 }, ...(path.dirname(file) === path.join(root, 'extensions') ? { canToggle: true as const } : {}) }); return; }
      const entries = paths(obj((await r.json(path.join(file, 'package.json')))?.pi).extensions).map((p) => path.resolve(file, p));
      if (!entries.length) for (const name of ['index.ts', 'index.js']) if (!entries.length && (await r.isFile(path.join(file, name)))) entries.push(path.join(file, name));
      if (!entries.length) return;
      const { version, ...info } = await packageInfo(r, file);
      add(file, { ...info, ...(version ? { version } : {}), from, enabled: on(file) && entries.some(on), brings: { skills: 0, hooks: 0, commands: 0, mcp: 0 } });
    };
    for (const e of await r.dir(path.join(base, 'extensions'))) if (e.name !== 'node_modules' && !isHookPlugin(r.home, e.path)) await extension(e.path, e.dir);
    for (const p of rules) {
      if (/^[!+-]|^builtin:|[*?]/.test(p)) continue;
      const file = at(p);
      const dir = await r.isDir(file);
      if (dir || (await r.isFile(file))) await extension(file, dir);
      else r.problems.add(`${r.show(path.join(base, 'settings.json'))} names an extension that isn't there: ${r.show(file)}.`);
    }
  }
  return { hooks: await pluginHooks(r, 'pi'), plugins: [...found.values()] };
}
