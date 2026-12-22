// The hooks and plugins of all four agents on this machine, read from their own
// files each time. Nothing is written here: see hookChange.ts for that.
import type { AgentHook, ExtrasList } from './types.js';
import { claudeExtras } from './claude.js';
import { codexExtras } from './codex.js';
import { opencodeExtras } from './opencode.js';
import { piExtras } from './pi.js';
import { eventRank } from './events.js';
import { MOMENTS } from './moments.js';
import { Reader } from './read.js';

const AGENTS = [['Claude Code', claudeExtras], ['Codex', codexExtras], ['OpenCode', opencodeExtras], ['Pi', piExtras]] as const;
const MAX_TEXT = 600;

export async function listExtras({ home, worktree }: { home: string; worktree?: string }): Promise<ExtrasList> {
  const r = new Reader(home);
  const found = await Promise.all(AGENTS.map(async ([label, read]) => {
    // One agent's config in a shape nobody expected must not hide the other three.
    try { return await read(r, worktree); } catch { r.problems.add(`Couldn't read ${label}'s setup.`); return { hooks: [], plugins: [] }; }
  }));
  const hooks: AgentHook[] = found.flatMap((f) => f.hooks);
  return {
    // Stable: within a moment, the agents' order and then their own.
    hooks: hooks.sort((a, b) => eventRank(a.event) - eventRank(b.event)),
    plugins: found.flatMap((f) => f.plugins).map((p) => (p.description.length > MAX_TEXT ? { ...p, description: `${p.description.slice(0, MAX_TEXT)}…` } : p)),
    problems: [...r.problems],
    moments: MOMENTS,
  };
}
