// OpenCode, checked against 2.4.3 with `opencode plugin list` on a made-up home,
// its config loader, and opencode.ai/docs/plugins:
// - `plugins` (and the older `plugin`) in opencode.json(c), in ~/.config/opencode,
//   the project and its .opencode; the arrays add up. `plugins` in cli.json is
//   for the terminal app.
// - every .ts/.js file and folder in plugin/ and plugins/ there loads by itself.
// - an entry starting with "-" turns off a plugin by the id its code declares,
//   "*" meaning all. Ids can't be read without running the code, so only an id
//   that is the package's or file's own name is matched here.
// These are programs, not hook commands: when they run is up to their code, so
// they are listed as plugins and never as hooks, and what they bring is unknown.
import path from 'node:path';
import type { AgentPlugin, ExtrasList } from './types.js';
import { maskSecrets } from './mask.js';
import { isStrados } from './hooks.js';
import { isObj, list, str, type Reader } from './read.js';

const NOTHING = { skills: 0, hooks: 0, commands: 0, mcp: 0 };
/** "@acme/tools@1.2.0" → its name and version. */
export function splitPackage(spec: string): { name: string; version?: string } {
  const at = spec.indexOf('@', 1);
  return at < 0 ? { name: spec } : { name: spec.slice(0, at), version: spec.slice(at + 1) || undefined };
}
/** Name, version and description of a folder of code. */
export async function packageInfo(r: Reader, dir: string): Promise<{ name: string; version?: string; description: string }> {
  const pkg = await r.json(path.join(dir, 'package.json'));
  return { name: str(pkg?.name) ?? path.basename(dir), version: str(pkg?.version), description: str(pkg?.description) ?? '' };
}

export async function opencodeExtras(r: Reader, worktree?: string): Promise<Pick<ExtrasList, 'hooks' | 'plugins'>> {
  const root = path.join(r.home, '.config', 'opencode');
  const found = new Map<string, AgentPlugin>();
  const switches: { on: boolean; what: string }[] = [];
  const add = (key: string, p: Omit<AgentPlugin, 'id' | 'agent' | 'enabled' | 'brings'>) =>
    found.set(key, { id: `opencode:${key}`, agent: 'opencode', ...p, enabled: true, brings: { ...NOTHING } });
  const folder = async (dir: string, from: string) => {
    const { version, ...info } = await packageInfo(r, dir);
    add(dir, { ...info, ...(version ? { version } : {}), from });
  };

  const dirs = [root, ...(worktree ? [worktree, path.join(worktree, '.opencode')] : [])];
  for (const dir of dirs) {
    for (const file of ['opencode.json', 'opencode.jsonc', ...(dir === root ? ['cli.json'] : [])]) {
      const config = await r.jsonc(path.join(dir, file));
      for (const entry of [...list(config?.plugin), ...list(config?.plugins)]) {
        const spec = str(Array.isArray(entry) ? entry[0] : isObj(entry) ? entry.package : entry);
        if (!spec) continue;
        if (spec.startsWith('-') || spec === '*' || spec.endsWith('.*')) { switches.push({ on: !spec.startsWith('-'), what: spec.replace(/^-/, '') }); continue; }
        if (/^(?:\.{1,2}[\\/]|file:\/\/|[\\/])/.test(spec)) {
          const at = path.resolve(dir, spec.replace(/^file:\/\//, ''));
          if (await r.isDir(at)) await folder(at, r.show(path.dirname(at)));
          else if (await r.isFile(at)) add(at, { name: path.basename(at), description: '', from: r.show(path.dirname(at)) });
          else r.problems.add(`${r.show(path.join(dir, file))} names a plugin that isn't there: ${r.show(at)}.`);
          continue;
        }
        const { name, version } = splitPackage(maskSecrets(spec));
        add(name, { name, description: '', ...(version ? { version } : {}), from: 'npm' });
      }
    }
    // Next to the project's own config they are not looked for, only in its .opencode.
    if (dir === worktree) continue;
    for (const sub of ['plugin', 'plugins']) {
      for (const e of await r.dir(path.join(dir, sub))) {
        if (e.dir) { if (e.name !== 'node_modules') await folder(e.path, r.show(path.join(dir, sub))); continue; }
        if (!/\.[jt]s$/.test(e.name) || e.name.endsWith('.d.ts')) continue;
        const strados = isStrados(e.name);
        add(e.path, {
          name: e.name.replace(/\.[jt]s$/, ''),
          description: strados ? 'Lets Strado show whether OpenCode is working or waiting.' : '',
          from: strados ? 'Strado' : r.show(path.join(dir, sub)),
        });
      }
    }
  }
  for (const p of found.values()) {
    for (const s of switches) if (s.what === '*' || s.what === p.name || (s.what.endsWith('.*') && p.name.startsWith(s.what.slice(0, -1)))) p.enabled = s.on;
  }
  return { hooks: [], plugins: [...found.values()] };
}
