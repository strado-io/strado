// Which folders each agent really looks in. Checked on 22 Dec 2026 by running
// the installed agents against a throwaway home with a differently named skill
// in every candidate folder: Claude Code 2.1.355 (its init message), Codex
// 0.179.0 (app-server skills/list), OpenCode 2.4.3 (GET /api/skill), Pi 1.9.1
// (its own package manager and skill loader).
//
//                      Claude            Codex             OpenCode           Pi
// ~/.claude/skills     yes               -                 yes                -
// ~/.agents/skills     -                 yes               yes                yes
// own folder           (the first row)   ~/.codex/skills   ~/.config/opencode ~/.pi/agent/skills
//                                                          /skill and /skills
// project              .claude/skills    .agents, .codex   .claude, .agents,  .agents, .pi
//                                                          .opencode/skill(s)
// looks deeper         no, one level     6 levels          6 levels           any depth
// linked folders       followed          followed          followed           followed
// dot folders          skipped           skipped, except   skipped            skipped
//                                        its own .system
// name it goes by      folder            frontmatter       folder             frontmatter
// same name twice      personal wins*    both load         last wins: claude, first wins: project
//                                                          agents, own;       .pi, .agents, then
//                                                          project after home home .pi, .agents
// run it               /name             $name*            @name*             /skill:name*
// switched off by      skillOverrides    [[skills.config]] permissions*       "-path" in skills
// no description       loads             not loaded        loads              not loaded
//
// * from the agent's documentation or source, not seen running.
//
// Claude also has: plugins (installed_plugins.json + enabledPlugins), run as
// /plugin:folder; a folder with .claude-plugin/plugin.json inside
// ~/.claude/skills is a plugin too ("name@skills-dir"); ~/.claude/skills/synced
// holds one folder per claude.ai account ("<org>_<account>") that Claude
// overwrites on every sync*. Codex runs plugin skills as $plugin:name.
//
// Not shown in the list, though an agent can load them: skills inside another
// skill's folder (Codex), loose .md files (OpenCode, Pi), extra folders and
// packages named in OpenCode's or Pi's settings, skills in folders above the
// project, the main checkout's .claude/skills when a worktree has none (Claude*),
// and skills that are part of the program (Claude, OpenCode).
import path from 'node:path';
import type { SkillAgentId } from './types.js';

export const AGENTS: { id: SkillAgentId; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'pi', label: 'Pi' },
];
export const labelOf = (id: SkillAgentId): string => AGENTS.find((a) => a.id === id)!.label;

export const MAX_DEPTH = 6;

export type Root = {
  dir: string;
  /** The folder as a person would write it: "~/.agents/skills". */
  shown: string;
  scope: 'personal' | 'project';
  readers: SkillAgentId[];
  /** The agent whose own folder this is. Absent for the shared one. */
  owner?: SkillAgentId;
  /** New links for `owner` go here (OpenCode reads two folders, one is enough). */
  links?: boolean;
  /** Codex's own skills, which it writes back at every start. */
  builtin?: boolean;
  /** On a name clash the higher one is used; for Claude, the lower. */
  rank: number;
};

type Row = [rel: string, readers: SkillAgentId[], owner: SkillAgentId | undefined, rank: number, links?: boolean];

// `rank` only has to be right between folders one agent reads, so one number does for all.
// OpenCode: claude < agents < its own, project above home. Pi: project above home, own above shared.
const PERSONAL: Row[] = [
  ['.claude/skills', ['claude', 'opencode'], 'claude', 1, true],
  ['.agents/skills', ['codex', 'opencode', 'pi'], undefined, 3],
  ['.codex/skills', ['codex'], 'codex', 0, true],
  ['.config/opencode/skill', ['opencode'], 'opencode', 5],
  ['.config/opencode/skills', ['opencode'], 'opencode', 6, true],
  ['.pi/agent/skills', ['pi'], 'pi', 3.5, true],
];
const PROJECT: Row[] = [
  ['.claude/skills', ['claude', 'opencode'], 'claude', 2, true],
  ['.agents/skills', ['codex', 'opencode', 'pi'], undefined, 4],
  ['.codex/skills', ['codex'], 'codex', 0, true],
  ['.opencode/skill', ['opencode'], 'opencode', 7],
  ['.opencode/skills', ['opencode'], 'opencode', 8, true],
  ['.pi/skills', ['pi'], 'pi', 9, true],
];

export function rootsFor(home: string, worktree?: string): Root[] {
  const make = (base: string, scope: Root['scope'], prefix: string) => ([rel, readers, owner, rank, links]: Row): Root =>
    ({ dir: path.join(base, rel), shown: `${prefix}${rel}`, scope, readers, owner, rank, links });
  const roots = PERSONAL.map(make(home, 'personal', '~/'));
  roots.push({
    dir: path.join(home, '.codex/skills/.system'), shown: '~/.codex/skills/.system',
    scope: 'personal', readers: ['codex'], owner: 'codex', rank: 0, builtin: true,
  });
  // A worktree that is the home folder itself would list everything twice.
  if (worktree) roots.push(...PROJECT.map(make(worktree, 'project', '')).filter((r) => !roots.some((o) => o.dir === r.dir)));
  return roots;
}
