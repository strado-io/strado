// The plugins that can be installed, checked against Claude Code 2.1.356, Codex
// 0.179.0, OpenCode 2.4.3 and Pi 1.9.1:
// - `claude plugin list --json --available`: about 7,000 in under a second. Only
//   Claude's official marketplace says how often each was installed.
// - `codex plugin list --json --available` also pages through the plugins of the
//   ChatGPT account over the network, which takes minutes. With `remote_plugin`
//   off for that one command it lists the marketplaces on this machine in 0.3 s.
//   It has no descriptions; those are in each plugin's own folder.
// - OpenCode and Pi have no list: they take an npm package or a git address.
import path from 'node:path';
import type { SkillAgentId } from '../skills/types.js';
import type { AgentPlugin, CatalogPlugin, PluginCatalog } from './types.js';
import { listExtras } from './index.js';
import { LIMITS, PluginError, reason, runAgent, tidy } from './program.js';
import { isObj, list, obj, Reader, str, type Obj } from './read.js';

const SHOWN = 40;
const KEPT_MS = 2 * 60_000;
const OFFICIAL = ['claude-plugins-official', 'openai-curated', 'openai-api-curated'];
const FREE: Partial<Record<SkillAgentId, string>> = {
  opencode: 'package-name or github:owner/repo',
  pi: 'npm:package-name or git:github.com/owner/repo',
};
type Item = CatalogPlugin & { installs: number };

/** Leaves the ChatGPT account's own plugins, and their slow list, out of it. */
export const CODEX_LOCAL = ['--disable', 'remote_plugin'];

const kept = new Map<string, { at: number; items: Promise<Item[]> }>();
export const forgetCatalog = (home: string, agent: SkillAgentId) => void kept.delete(`${agent}:${home}`);

function available(home: string, agent: 'claude' | 'codex'): Promise<Item[]> {
  const key = `${agent}:${home}`;
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEPT_MS) return hit.items;
  const entry = { at: Date.now(), items: read(home, agent) };
  kept.set(key, entry);
  entry.items.catch(() => { if (kept.get(key) === entry) kept.delete(key); });
  return entry.items;
}

async function read(home: string, agent: 'claude' | 'codex'): Promise<Item[]> {
  const args = ['plugin', 'list', '--json', '--available'];
  let ran = await runAgent(agent, home, agent === 'codex' ? [...args, ...CODEX_LOCAL] : args, LIMITS.list);
  // A Codex from before that switch has no such slow list either.
  if (agent === 'codex' && /unknown feature/i.test(ran.err)) ran = await runAgent(agent, home, args, LIMITS.list);
  if (ran.code !== 0) throw new PluginError(reason(agent, ran, home));
  let found: Obj[];
  try { found = list(obj(JSON.parse(ran.out)).available).filter(isObj); } catch { throw new PluginError("Its list of plugins came back in a form Strado can't read."); }

  const r = new Reader(home);
  return (await Promise.all(found.map(async (p): Promise<Item | undefined> => {
    const ref = str(p.pluginId), name = str(p.name), from = str(p.marketplaceName);
    if (!ref || !name || !from || p.installPolicy === 'NOT_AVAILABLE') return undefined;
    const at = agent === 'codex' ? str(obj(p.source).path) : undefined;
    const manifest = at && path.isAbsolute(at) ? ((await r.json(path.join(at, '.codex-plugin', 'plugin.json'))) ?? (await r.json(path.join(at, '.claude-plugin', 'plugin.json')))) : undefined;
    const face = obj(manifest?.interface);
    return {
      ref, from, name: str(face.displayName) ?? name,
      description: tidy(str(p.description) ?? str(face.shortDescription) ?? str(manifest?.description) ?? '', home),
      installs: typeof p.installCount === 'number' ? p.installCount : 0,
    };
  }))).filter((p): p is Item => p !== undefined);
}

/** Lower is better; -1 is no match. Every word has to be somewhere. */
function rank(p: Item, words: string[]): number {
  if (!words.length) return 0;
  const name = `${p.name} ${p.ref.slice(0, p.ref.lastIndexOf('@'))}`.toLowerCase();
  const all = `${name} ${p.from} ${p.description}`.toLowerCase();
  if (!words.every((w) => all.includes(w))) return -1;
  const typed = words.join(' ');
  const names = [p.name.toLowerCase(), p.ref.slice(0, p.ref.lastIndexOf('@')).toLowerCase()].flatMap((n) => [n, n.replace(/[-_]/g, ' ')]);
  if (names.includes(typed)) return 0;
  if (names.some((n) => n.startsWith(typed))) return 1;
  const parts = name.split(/[^\p{L}\p{N}]+/u);
  if (words.every((w) => parts.some((x) => x.startsWith(w)))) return 2;
  return words.every((w) => name.includes(w)) ? 3 : 4;
}

/** Plugins Claude or Codex installed from a marketplace, which their lists leave out or keep apart. */
const fromMarket = (p: AgentPlugin) => !/@(?:skills-dir|synced|builtin)$/.test(p.id);

export async function pluginCatalog({ home }: { home: string }, agent: SkillAgentId, search: string): Promise<PluginCatalog> {
  const free = FREE[agent];
  if (free || agent === 'opencode' || agent === 'pi') return { plugins: [], total: 0, free };
  const [offered, extras] = await Promise.all([available(home, agent), listExtras({ home })]);
  const items = new Map(offered.map((p) => [p.ref, p]));
  for (const p of extras.plugins) {
    if (p.agent !== agent || !fromMarket(p)) continue;
    const ref = p.id.slice(agent.length + 1);
    items.set(ref, { installs: 0, ref, name: p.name, description: p.description, from: p.from ?? '', ...items.get(ref), installed: true });
  }
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const official = (p: Item) => Number(!OFFICIAL.includes(p.from));
  const hits = [...items.values()].map((p) => ({ p, at: rank(p, words) })).filter((h) => h.at >= 0)
    .sort((a, b) => a.at - b.at || official(a.p) - official(b.p) || b.p.installs - a.p.installs || a.p.name.localeCompare(b.p.name, 'en'));
  return { plugins: hits.slice(0, SHOWN).map(({ p: { installs: _, ...p } }) => p), total: hits.length };
}
