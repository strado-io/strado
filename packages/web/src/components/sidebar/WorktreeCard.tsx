// A worktree's row in the sidebar, under a Focus or its repo: its most
// human name and what is live on it, and in a Focus the repo it belongs to on a
// second line. Its branch and what is open in it are in the row's hover card. The surface (hover, open, picked)
// and behaviour are the caller's; this is only the shape.

/** Palette for repo avatars (tinted like the tab tiles); a repo keeps its colour by a hash of its id. */
const AVATAR_COLORS = [
  'bg-violet-400/10 ring-violet-400/20 text-violet-200',
  'bg-sky-400/10 ring-sky-400/20 text-sky-200',
  'bg-emerald-400/10 ring-emerald-400/20 text-emerald-200',
  'bg-amber-400/10 ring-amber-400/20 text-amber-200',
  'bg-rose-400/10 ring-rose-400/20 text-rose-200',
  'bg-teal-400/10 ring-teal-400/20 text-teal-200',
];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Two letters: the initials of the first two words, else the first two letters. */
export function repoInitials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = words.length >= 2 ? words[0]![0]! + words[1]![0]! : (words[0] ?? '??').slice(0, 2);
  return letters.toUpperCase();
}

export function RepoAvatar({ id, name }: { id: string; name: string }) {
  const color = AVATAR_COLORS[hash(id) % AVATAR_COLORS.length]!;
  return (
    // The same 20px tinted tile the tab bar puts under a tab's icon (hub/TabTile).
    <span aria-hidden data-testid="repo-tile" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[9px] font-semibold leading-none ring-1 ring-inset ${color}`}>
      {repoInitials(name)}
    </span>
  );
}

export function WorktreeCard({ repo, title, active, muted = false, onOpen, label, agent, meta }: {
  /** Named only where the heading above doesn't: in a Focus, which spans repos. */
  repo?: { id: string; name: string } | null;
  title: string;
  active: boolean;
  /** An unreachable runner's row: still here, but quiet. */
  muted?: boolean;
  onOpen: () => void;
  /** Accessible name of the whole row's button. */
  label: string;
  /** Only while an agent works or waits on you: rowBits' agentMark. */
  agent?: React.ReactNode;
  /** At the end: PR, changes, run dot, runner. */
  meta?: React.ReactNode;
}) {
  const color = active ? 'text-zinc-100' : muted ? 'text-zinc-600' : 'text-zinc-400 group-hover:text-zinc-200';
  const live = meta && <span className="flex shrink-0 items-center gap-1.5">{meta}</span>;
  return (
    // The whole row opens the worktree; the title button carries the
    // accessible name and keyboard focus, and its click bubbles up here.
    <div onClick={onOpen} className={`flex min-w-0 flex-1 cursor-pointer flex-col justify-center px-2 ${repo ? 'h-[38px]' : 'h-7'}`}>
      <div className="flex min-w-0 items-center gap-1.5">
        <button type="button" aria-label={label} title={label} className={`min-w-0 flex-1 truncate text-left text-[13px] ${repo ? 'leading-[18px]' : 'leading-5'} ${color}`}>{title}</button>
        {agent && <span className="flex shrink-0 items-center">{agent}</span>}
        {!repo && live}
      </div>
      {/* The quieter line takes what is live too, so the name has the first to itself. */}
      {repo && (
        <div className="flex h-[14px] min-w-0 items-center gap-1.5">
          <span data-card-repo title={repo.name} className={`min-w-0 flex-1 truncate text-[11px] leading-[14px] ${muted ? 'text-zinc-600' : 'text-zinc-500'}`}>{repo.name}</span>
          {live}
        </div>
      )}
    </div>
  );
}
