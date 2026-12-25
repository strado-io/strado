// Skills that come with a plugin. Each agent keeps old versions of a plugin
// around, so these go by what is installed, never by what is in the cache.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { SkillAgentId } from './types.js';
import { mainCheckout } from '../extras/read.js';
import type { Root } from './facts.js';
import { inside, scanRoot, type Gate, type Scan } from './scan.js';
import { isObj, readJson, strings, type ClaudeSettings, type CodexSettings, type Json } from './settings.js';

export type PluginSkill = {
  agent: SkillAgentId;
  /** The plugin's name, which is also what goes before the colon. */
  plugin: string;
  real: string;
  /** What Claude calls it after the colon. Codex goes by the frontmatter. */
  folder: string;
  on: boolean;
  /** Why it is off. */
  why?: string;
};

const list = async (dir: string) => fsp.readdir(dir, { withFileTypes: true }).catch(() => []);

async function skillDirs(plugin: string, declared: string[], io: Gate): Promise<string[]> {
  const base = await fsp.realpath(plugin).catch(() => null);
  if (!base) return [];
  // A plugin's manifest must not lead Strado to files outside the plugin.
  const within = async (dir: string) => {
    const real = await fsp.realpath(dir).catch(() => null);
    return real && (real === base || inside(base, real)) ? real : null;
  };
  const isSkill = (dir: string) => fsp.stat(path.join(dir, 'SKILL.md')).then((s) => s.isFile(), () => false);
  const found = new Set<string>();
  for (const rel of ['skills', ...declared]) {
    const real = await within(path.resolve(base, rel));
    if (!real) continue;
    if (await isSkill(real)) { found.add(real); continue; }
    const dirs = (await list(real)).filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isSymbolicLink()));
    await Promise.all(dirs.map((e) => io(async () => {
      const dir = await within(path.join(real, e.name));
      if (dir && await isSkill(dir)) found.add(dir);
    })));
  }
  return [...found];
}

export async function claudePlugins(home: string, worktree: string | undefined, s: ClaudeSettings, scans: Scan[], io: Gate): Promise<PluginSkill[]> {
  type Plugin = { dir: string; name?: string; id: (name: string) => string; needsYes: boolean; declared: string[]; why?: string };
  const plugins: Plugin[] = [];

  const main = worktree && await mainCheckout(worktree);
  const installed = (await readJson(path.join(home, '.claude/plugins/installed_plugins.json'))).plugins;
  for (const [id, installs] of Object.entries(isObj(installed) ? installed : {})) {
    // An install for one project counts there and in its linked worktrees only.
    const here = (Array.isArray(installs) ? installs : []).filter(isObj)
      .filter((i) => !i.projectPath || i.projectPath === worktree || i.projectPath === main);
    const use = here.find((i) => i.projectPath) ?? here[0];
    if (typeof use?.installPath !== 'string') continue;
    const entry: Json = isObj(use.entryDeclarations) ? use.entryDeclarations : {};
    plugins.push({ dir: use.installPath, name: id.replace(/@[^@]*$/, ''), id: () => id, needsYes: true, declared: strings(entry.skills) });
  }
  // Plugins the claude.ai account brings, for the account that is signed in.
  if (s.bucket) {
    const dir = path.join(home, '.claude/plugins/synced', s.bucket);
    for (const e of await list(dir)) {
      if (e.isDirectory() && !e.name.startsWith('.')) plugins.push({ dir: path.join(dir, e.name), id: (n) => `${n}@synced`, needsYes: false, declared: [] });
    }
  }
  // A folder in .claude/skills that is a plugin.
  for (const scan of scans) {
    if (scan.root.owner !== 'claude') continue;
    for (const dir of scan.pluginDirs) {
      plugins.push({
        dir, id: (n) => `${n}@skills-dir`, needsYes: false, declared: [],
        why: scan.root.scope === 'project' && !s.trusted ? 'Claude Code loads it once you trust this project there.' : undefined,
      });
    }
  }

  const out = await Promise.all(plugins.map(async (p) => {
    const manifest = await readJson(path.join(p.dir, '.claude-plugin/plugin.json'));
    const name = p.name ?? (typeof manifest.name === 'string' ? manifest.name : path.basename(p.dir));
    const set = s.enabled[p.id(name)];
    const on = p.needsYes ? set === true : typeof set === 'boolean' ? set : manifest.defaultEnabled !== false;
    const dirs = await skillDirs(p.dir, [...strings(manifest.skills), ...p.declared], io);
    return dirs.map((real): PluginSkill => ({
      agent: 'claude', plugin: name, real, folder: path.basename(real), on: on && !p.why,
      why: on ? p.why : `The ${name} plugin is switched off in Claude Code.`,
    }));
  }));
  return out.flat();
}

/** Codex's own choice among cached versions: "local", else the highest. */
export function activeVersion(names: string[]): string | undefined {
  if (names.includes('local')) return 'local';
  const nums = (v: string) => /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v)?.slice(1, 4).map(Number);
  return [...names].sort((a, b) => {
    const x = nums(a), y = nums(b);
    if (x && y) for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return a < b ? -1 : a > b ? 1 : 0;
  }).at(-1);
}

export async function codexPlugins(home: string, s: CodexSettings, io: Gate): Promise<PluginSkill[]> {
  const cache = path.join(home, '.codex/plugins/cache');
  const folders = async (dir: string) => (await list(dir)).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  const one = async (market: string, plugin: string): Promise<PluginSkill[]> => {
    const dir = path.join(cache, market, plugin);
    const set = s.plugins.get(`${plugin}@${market}`);
    // Installed from the ChatGPT account: the switch is there, not on this machine.
    const remote = set === undefined && await fsp.stat(path.join(dir, '.codex-remote-plugin-install.json')).then(() => true, () => false);
    if (set === undefined && !remote) return [];
    const version = activeVersion(await folders(dir));
    if (!version) return [];
    const base = path.join(dir, version);
    const manifest = await readJson(path.join(base, '.codex-plugin/plugin.json'));
    const name = typeof manifest.name === 'string' ? manifest.name : plugin;
    const at = path.resolve(base, strings(manifest.skills)[0] ?? 'skills');
    if (!inside(base, at)) return [];
    const root: Root = { dir: at, shown: at, scope: 'personal', readers: ['codex'], rank: 0 };
    const realBase = await fsp.realpath(base);
    return ((await scanRoot(root, io))?.findings ?? []).filter((f) => !f.empty && inside(realBase, f.real)).map((f) => ({
      agent: 'codex', plugin: name, real: f.real, folder: path.basename(f.at), on: set === true,
      why: set ? undefined : remote
        ? `The ${name} plugin comes from your ChatGPT account, and Strado can't see whether it is on there.`
        : `The ${name} plugin is switched off in Codex.`,
    }));
  };
  const out = await Promise.all((await folders(cache)).map(async (market) =>
    Promise.all((await folders(path.join(cache, market))).map((plugin) => one(market, plugin)))));
  return out.flat(2);
}
