// Settings → Skills, the reading half: every skill once, with the agents that
// load it. What each agent does is in facts.ts.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Skill, SkillAgentId, SkillAgentUse, SkillSource } from './types.js';
import { AGENTS, labelOf, rootsFor } from './facts.js';
import { claudePlugins, codexPlugins, type PluginSkill } from './plugins.js';
import { gate, inside, readSkillFile, scanRoot, type Finding, type Scan, type SkillFile } from './scan.js';
import { claudeSettings, codexSettings, opencodeDenies, piExcludes } from './settings.js';

export type Where = { home: string; worktree?: string };

/** A skill with what the changes in change.ts need to know about it. */
export type Entry = { skill: Skill; file: SkillFile; findings: Finding[]; plugins: PluginSkill[] };
export type Listing = { entries: Entry[]; scans: Scan[] };

type Raw = {
  real: string; name: string; file: SkillFile; findings: Finding[]; plugins: PluginSkill[];
  source: SkillSource; from?: string; locked?: string;
};
/** One way an agent reaches a skill. Two with the same `key` clash, and one of them is used. */
type Way = { raw: Raw; key: string; rank: number; at: string; finding?: Finding; invoke?: string };

const ORDER: SkillSource[] = ['personal', 'project', 'synced', 'plugin', 'builtin'];
const idOf = (real: string) => crypto.createHash('sha256').update(real).digest('base64url').slice(0, 20);

export async function listSkills({ home, worktree }: Where): Promise<Listing> {
  const io = gate(32);
  const [claude, codex, denied, excluded, maybe] = await Promise.all([
    claudeSettings(home, worktree), codexSettings(home), opencodeDenies(home, worktree), piExcludes(home, worktree),
    Promise.all(rootsFor(home, worktree).map((r) => scanRoot(r, io))),
  ]);
  const scans = maybe.filter((s): s is Scan => !!s);
  const plugins = (await Promise.all([claudePlugins(home, worktree, claude, scans, io), codexPlugins(home, codex, io)])).flat();

  const byDir = new Map<string, { findings: Finding[]; plugins: PluginSkill[] }>();
  const at = (real: string) => {
    let found = byDir.get(real);
    if (!found) byDir.set(real, found = { findings: [], plugins: [] });
    return found;
  };
  for (const f of scans.flatMap((s) => s.findings)) at(f.real).findings.push(f);
  for (const p of plugins) at(p.real).plugins.push(p);

  const synced = await fsp.realpath(path.join(home, '.claude/skills/synced')).catch(() => null);
  const realWorktree = worktree && await fsp.realpath(worktree).catch(() => null);

  const raws = await Promise.all([...byDir].map(async ([real, found]): Promise<Raw> => {
    const file = await io(() => readSkillFile(real));
    const base = { real, file, name: file.name || path.basename(real), ...found };
    const plugin = found.plugins[0]?.plugin;
    if (plugin) return { ...base, source: 'plugin', from: plugin, locked: `It comes with the ${plugin} plugin, and an update would undo a change.` };
    if (found.findings.some((f) => f.root.builtin)) return { ...base, source: 'builtin', locked: 'It is built into Codex, which writes it back.' };
    if (synced && inside(synced, real)) {
      return { ...base, source: 'synced', locked: 'It comes from your claude.ai account. Change it there: the next sync would undo a change here.' };
    }
    const holder = scans.find((s) => !s.root.builtin && inside(s.real, real));
    const { scope } = holder?.root ?? found.findings.find((f) => f.root.scope === 'personal')?.root ?? found.findings[0]!.root;
    const locked = !holder ? `Its files are outside the agents' skill folders, in ${real}. Change it there.`
      // A project's skill folder can itself be a link, to anywhere.
      : scope === 'project' && !(realWorktree && inside(realWorktree, real)) ? 'This project\'s skill folder is a link that leads out of the project.'
        : file.outside ? file.problem : undefined;
    return { ...base, source: scope, from: scope === 'project' ? path.basename(worktree!) : undefined, locked };
  }));

  const waysFor = (agent: SkillAgentId, raw: Raw): Way[] => {
    // Only a name without spaces can be typed.
    const typed = (mark: string, name: string) => (/\s/.test(name) || (agent === 'claude' && raw.file.hidden) ? undefined : mark + name);
    const ways: Way[] = [];
    for (const f of raw.findings) {
      if (f.empty || !f.root.readers.includes(agent)) continue;
      const folder = path.basename(f.at);
      const way = { raw, finding: f, at: f.at, rank: f.root.rank };
      if (agent === 'codex') ways.push({ ...way, key: f.at, invoke: typed('$', raw.name) });
      else if (agent === 'opencode') ways.push({ ...way, key: folder, invoke: typed('@', folder) });
      else if (agent === 'pi') ways.push({ ...way, key: raw.name, invoke: typed('/skill:', raw.name) });
      else if (raw.source === 'synced' && !f.link) {
        const [, bucket] = path.relative(f.root.dir, f.at).split(path.sep);
        const key = `anthropic-skills:${folder}`;
        if (f.root.scope === 'personal' && f.depth === 3 && claude.sync && bucket === claude.bucket) ways.push({ ...way, key, invoke: typed('/', key) });
      } else if (f.depth === 1 && !/^(synced|anthropic-skills(:.*)?)$/i.test(folder)) {
        ways.push({ ...way, key: folder, rank: -f.root.rank, invoke: typed('/', folder) });
      }
    }
    for (const p of raw.plugins) {
      if (p.agent !== agent || !p.on) continue;
      const key = `${p.plugin}:${agent === 'claude' ? p.folder : raw.name}`;
      ways.push({ raw, at: p.real, rank: 0, key: agent === 'claude' ? key : p.real, invoke: typed(agent === 'claude' ? '/' : '$', key) });
    }
    return ways;
  };
  const switchedOff = (agent: SkillAgentId, w: Way): boolean => {
    if (agent === 'claude') return claude.overrides[w.key] === 'off';
    if (agent === 'opencode') return denied(w.key);
    if (agent === 'pi') return !!w.finding && excluded(w.at, w.finding.root.dir, w.finding.root.scope === 'project');
    const names = [w.raw.name, ...w.raw.plugins.map((p) => `${p.plugin}:${w.raw.name}`)];
    const file = path.join(w.raw.real, 'SKILL.md');
    return codex.rules.filter((r) => (r.path ? r.path === file : !!r.name && names.includes(r.name))).at(-1)?.enabled === false;
  };

  const uses = new Map<Raw, SkillAgentUse[]>(raws.map((r) => [r, []]));
  for (const { id: agent, label } of AGENTS) {
    const seen = raws.map((raw) => {
      const all = waysFor(agent, raw);
      return { raw, all, live: loads(agent, raw.file) ? all.filter((w) => !switchedOff(agent, w)) : [] };
    });
    const winners = new Map<string, Way>();
    for (const w of seen.flatMap((s) => s.live)) {
      const had = winners.get(w.key);
      // Within one folder OpenCode keeps the last it reads and Pi the first.
      if (!had || w.rank > had.rank || (w.rank === had.rank && (agent === 'opencode' ? w.at > had.at : w.at < had.at))) winners.set(w.key, w);
    }
    for (const { raw, all, live } of seen) {
      const won = live.find((w) => winners.get(w.key) === w);
      const fixed = won ? whyStuckOn(agent, raw)
        : live[0] ? `${label} uses another skill with this name instead: ${winners.get(live[0].key)!.raw.real}`
          : !all.length ? whyStuckOff(agent, raw, scans)
            : loads(agent, raw.file) ? `It is switched off in ${label}'s own settings.` : `${label} can't load it: see the problem with its SKILL.md.`;
      uses.get(raw)!.push({ id: agent, on: !!won, ...(fixed ? { fixed } : {}), ...(won?.invoke ? { invoke: won.invoke } : {}) });
    }
  }

  const entries = raws.map((raw): Entry => ({
    skill: {
      id: idOf(raw.real), name: raw.name, description: raw.file.description ?? '', source: raw.source,
      ...(raw.from ? { from: raw.from } : {}), dir: raw.real, agents: uses.get(raw)!, editable: !raw.locked,
      ...(raw.locked ? { locked: raw.locked } : {}), ...(raw.file.problem ? { problem: raw.file.problem } : {}),
    },
    file: raw.file, findings: raw.findings, plugins: raw.plugins,
  }));
  entries.sort((a, b) => ORDER.indexOf(a.skill.source) - ORDER.indexOf(b.skill.source)
    || a.skill.name.localeCompare(b.skill.name) || (a.skill.dir < b.skill.dir ? -1 : 1));
  return { entries, scans };
}

/** Whether this agent accepts the SKILL.md at all. */
function loads(agent: SkillAgentId, f: SkillFile): boolean {
  if (f.missing || f.unreadable) return false;
  if (agent === 'claude' || f.outside) return true;
  if (agent === 'opencode') return f.kind !== 'broken';
  if (!f.description) return false;
  return agent === 'codex' ? !f.bom && (f.kind === 'ok' || f.kind === 'loose') : f.kind === 'ok';
}

/** Why it can't be switched off for this agent, or nothing when taking away links does it. */
function whyStuckOn(agent: SkillAgentId, raw: Raw): string | undefined {
  if (raw.plugins.some((p) => p.agent === agent)) return `It comes with a plugin. Switch the plugin off in ${labelOf(agent)} instead.`;
  if (raw.source === 'builtin') return 'It is built into Codex.';
  const mine = raw.findings.filter((f) => f.root.readers.includes(agent));
  if (raw.source === 'synced' && agent === 'claude' && mine.some((f) => !f.link)) return 'It comes from your claude.ai account. Switch it off there.';
  const shared = mine.find((f) => !f.root.owner);
  if (shared) return `It is in ${shared.root.shown}, which Codex, OpenCode and Pi all read.`;
  const other = mine.find((f) => f.root.owner !== agent);
  if (other) return `${labelOf(agent)} also reads ${labelOf(other.root.owner!)}'s skill folder, ${other.root.shown}.`;
  if (mine.some((f) => !f.link)) return `The skill itself is in ${labelOf(agent)}'s folder. Remove the skill to take it away.`;
  // Its files are somewhere Strado doesn't look, so without this link it would be gone from the list.
  if (raw.findings.every((f) => mine.includes(f))) return 'This is the only link to it. Without it, no agent would find the skill.';
  return undefined;
}

/** Why it can't be switched on for this agent, or nothing when a link does it. */
function whyStuckOff(agent: SkillAgentId, raw: Raw, scans: Scan[]): string | undefined {
  if (raw.file.missing || raw.file.unreadable) return 'No agent can load it: see the problem with its SKILL.md.';
  const own = raw.plugins.find((p) => p.agent === agent);
  if (own) return own.why;
  if (raw.plugins[0]) return `It belongs to a ${labelOf(raw.plugins[0].agent)} plugin, whose folder moves with every update, so a link to it would break.`;
  if (raw.source === 'builtin') return 'It is built into Codex, only for Codex.';
  if (raw.source === 'synced') {
    return agent === 'claude' ? 'It was synced for another claude.ai account, or syncing is off.'
      : 'It comes from your claude.ai account, which can take it away at any sync, so a link to it could break.';
  }
  const name = linkName(raw.findings);
  const taken = scans.some((s) => s.root.links && s.root.owner === agent && s.root.scope === raw.source
    && s.findings.some((f) => f.depth === 1 && path.basename(f.at) === name));
  return taken ? `${labelOf(agent)} already has another skill called ${name}.` : undefined;
}

/** What a new link to the skill is called: as it is known now, since agents go by the folder's name. */
export function linkName(findings: Finding[]): string {
  return path.basename((findings.find((f) => !f.link) ?? findings[0]!).at);
}
