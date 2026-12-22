// The worktrees in no Focus, under their repo: the whole sidebar for someone
// who uses no Focuses, and what is left over below them for someone who does.
// A repo folds; with many rows they start folded, so the Focuses stay in view.
import { useState } from 'react';
import type { RepoConfig } from '../../types';
import { PlusIcon } from '../hub/icons';
import { Menu, type MenuItem } from './rowBits';
import { repoAccent } from './WorktreeCard';

const OPEN_KEY = 'strado:loose-repos-open';
/** More loose rows than this in the space: repos start folded. */
export const LOOSE_OPEN_MAX = 12;

export type LooseGroup = { id: string; name: string; repo: RepoConfig | null; rows: React.ReactNode[]; hasActive: boolean };

function readOpen(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, boolean> : {};
  } catch { return {}; }
}

export function LooseWorktrees({ groups, heading, forceOpen, onNewWorktree, menuFor }: {
  groups: LooseGroup[];
  /** Said only when there are Focuses above to be told apart from. */
  heading: boolean;
  /** Searching: every match shows. */
  forceOpen: boolean;
  onNewWorktree: (repoId: string) => void;
  menuFor: (repo: RepoConfig) => MenuItem[];
}) {
  const [chosen, setChosen] = useState(readOpen);
  const set = (id: string, open: boolean) => setChosen((cur) => {
    const next = { ...cur, [id]: open };
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* storage off: this render only */ }
    return next;
  });
  if (groups.length === 0) return null;
  const few = groups.reduce((n, g) => n + g.rows.length, 0) <= LOOSE_OPEN_MAX;
  return (
    <section aria-label="Worktrees" className={`flex flex-col gap-0.5 ${heading ? 'mt-3' : 'mt-1'}`}>
      {heading && <h2 className="px-2 pb-0.5 text-[11px] text-zinc-500">Not in a focus</h2>}
      {groups.map((g) => {
        const open = forceOpen || (chosen[g.id] ?? (few || g.hasActive));
        return (
          <div key={g.id} data-testid="loose-repo" className="flex flex-col">
            <div className="group flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 hover:bg-[rgb(var(--pane-edge)/0.05)]">
              <button type="button" aria-expanded={open} aria-label={open ? `Fold ${g.name}` : `Show ${g.name}`} title={g.name} onClick={() => set(g.id, !open)}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left text-zinc-500">
                <svg viewBox="0 0 24 24" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden
                  className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}><path d="m9 18 6-6-6-6" /></svg>
                <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full opacity-80 ${repoAccent(g.id)}`} />
                <span className={`min-w-0 truncate text-[13px] font-medium ${g.hasActive ? 'text-zinc-200' : 'text-zinc-400'}`}>{g.name}</span>
                {!open && g.rows.length > 0 && <span className="shrink-0 text-[11px] tabular-nums text-zinc-600">{g.rows.length}</span>}
              </button>
              {g.repo && (
                <>
                  <button type="button" aria-label={`New worktree in ${g.name}`} title="New worktree" onClick={() => { set(g.id, true); onNewWorktree(g.repo!.id); }}
                    className="pointer-events-none flex h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-500 opacity-0 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
                    <PlusIcon size={13} />
                  </button>
                  {menuFor(g.repo).length > 0 && <Menu label={`${g.name} actions`} items={menuFor(g.repo)} />}
                </>
              )}
            </div>
            {open && g.rows.length > 0 && <div className="flex flex-col gap-1.5 px-px pb-2 pt-0.5">{g.rows}</div>}
          </div>
        );
      })}
    </section>
  );
}
