import { memo, useEffect, useRef, useState } from 'react';
import type { MergeRequest, Worktree } from '../types';
import { useWorkspace } from '../hooks/useWorkspace';
import { useActivityBeacon } from '../hooks/useActivityBeacon';
import { useOutsideClick } from '../hooks/useDismiss';
import { api, ApiClientError } from '../api';
import { parseUnifiedDiff, hunkPatch, type ParsedDiff, type DiffHunk, type DiffLine } from '../lib/diff';
import { GitTreePanel } from '../components/GitTreePanel';
import { announceGitChange, GIT_REFRESH_EVENT } from '../components/GitPill';
import { MrReviewModal } from '../components/MrReviewModal';
import { CreateMrDialog } from '../components/CreateMrDialog';
import { DiscardIcon, MinusIcon, PlusIcon } from '../components/hub/icons';
import { errMessage } from '../lib/errMessage';

function BranchGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <circle cx="6" cy="5" r="2.5" />
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="7" r="2.5" />
      <path d="M6 7.5v9" />
      <path d="M18 9.5c0 4-6 3.5-11 7" />
    </svg>
  );
}

type ChangeFile = Awaited<ReturnType<typeof api.worktrees.git.changes>>['files'][number];

// Bare colored monograms (VS Code style) — the letter is the signal, no box.
const STATUS_CHIP: Record<string, string> = {
  A: 'text-emerald-400',
  M: 'text-amber-400',
  D: 'text-red-400',
  R: 'text-blue-400',
  U: 'text-blue-400',
};

function splitPath(p: string): { dir: string; base: string } {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? { dir: '', base: p } : { dir: p.slice(0, idx + 1), base: p.slice(idx + 1) };
}

function Spinner() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" className="animate-spin">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.25" />
      <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function RemoteMenu({
  label,
  menuTitle,
  icon,
  disabled,
  pending,
  searchable = false,
  loadItems,
  onPick,
}: {
  label: string;
  menuTitle: string;
  icon: React.ReactNode;
  disabled: boolean;
  pending: boolean;
  searchable?: boolean;
  loadItems: () => Promise<string[]>;
  onPick: (item: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useOutsideClick(rootRef, open, () => setOpen(false));

  const toggle = () => {
    setOpen((p) => !p);
    setQuery('');
    if (!open && items === null) {
      setLoadError(null);
      // A failed load leaves items null, so the next open asks again.
      loadItems().then(setItems).catch((e) => setLoadError(errMessage(e)));
    }
  };

  const filtered = items?.filter((i) => i.toLowerCase().includes(query.toLowerCase())) ?? null;

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={toggle}
        disabled={disabled}
        title={label}
        aria-label={label}
        className="inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {pending ? <Spinner /> : icon}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 w-64 overflow-hidden rounded-md border border-zinc-700 bg-zinc-900 shadow-xl">
          <div className="border-b border-zinc-800 px-2 py-1 text-[10px] uppercase tracking-wide text-zinc-500">
            {menuTitle}
          </div>
          {searchable && (
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search branches…"
              aria-label={`${label} search`}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter' && filtered?.[0]) {
                  setOpen(false);
                  onPick(filtered[0]);
                }
              }}
              className="w-full border-b border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 outline-none placeholder:text-zinc-600"
            />
          )}
          <div className="max-h-64 overflow-auto py-1">
            {filtered === null && (loadError
              ? <div className="px-2 py-1.5 text-xs text-red-300">{loadError}</div>
              : <div className="px-2 py-1.5 text-xs text-zinc-600">Loading…</div>)}
            {filtered?.length === 0 && <div className="px-2 py-1.5 text-xs text-zinc-600">No matches</div>}
            {filtered?.map((r) => (
              <button
                key={r}
                onClick={() => {
                  setOpen(false);
                  onPick(r);
                }}
                className="block w-full truncate px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Memoized: the lines array reference only changes when the diff is
// refetched, so staging one hunk doesn't re-render every other hunk's rows.
const DiffLinesView = memo(function DiffLinesView({ lines }: { lines: DiffLine[] }) {
  return (
    // w-max lets the widest line set the width so long lines scroll sideways
    // instead of being clipped by the hunk box.
    <div className="diff-surface diff-code-font w-max min-w-full">
      {lines.map((l, i) => (
        <div
          key={i}
          className={`diff-line grid grid-cols-[3rem_3rem_1fr] whitespace-pre text-xs ${
            l.kind === 'add'
              ? 'diff-line-add'
              : l.kind === 'del'
                ? 'diff-line-del'
                : 'diff-line-context'
          }`}
        >
          <span className="diff-line-number px-2 text-right">{l.oldNo ?? ''}</span>
          <span className="diff-line-number px-2 text-right">{l.newNo ?? ''}</span>
          <span className="px-2">{l.text}</span>
        </div>
      ))}
    </div>
  );
});

// Hunks over this many lines start collapsed to keep worst-case DOM bounded.
const COLLAPSE_THRESHOLD = 400;
const COLLAPSED_PREVIEW = 200;

const HunkBlock = memo(
  function HunkBlock({
    diff,
    hunk,
    buttonLabel,
    showButton,
    disabled,
    onApply,
    discardLabel,
    onDiscard,
  }: {
    diff: ParsedDiff;
    hunk: DiffHunk;
    buttonLabel: string;
    showButton: boolean;
    disabled: boolean;
    onApply: (diff: ParsedDiff, hunk: DiffHunk) => void;
    discardLabel?: string;
    onDiscard?: (diff: ParsedDiff, hunk: DiffHunk) => void;
  }) {
    const [expanded, setExpanded] = useState(false);
    const oversized = hunk.lines.length > COLLAPSE_THRESHOLD;
    const visible = oversized && !expanded ? hunk.lines.slice(0, COLLAPSED_PREVIEW) : hunk.lines;
    return (
      // content-visibility lets the browser skip layout/paint for offscreen
      // hunks — the main cost of large diffs is DOM volume, not git.
      <div className="diff-hunk mb-3 overflow-hidden rounded border [contain-intrinsic-size:auto_240px] [content-visibility:auto]">
        <div className="diff-hunk-header diff-code-font flex items-center justify-between gap-2 px-2 py-1 text-[11px]">
          <span className="min-w-0 truncate font-mono">{hunk.header}</span>
          <span className="flex shrink-0 items-center gap-1">
            {showButton && discardLabel && onDiscard && (
              <button
                onClick={() => onDiscard(diff, hunk)}
                disabled={disabled}
                className="diff-hunk-action diff-hunk-action-danger rounded px-2 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {discardLabel}
              </button>
            )}
            {showButton && (
              <button
                onClick={() => onApply(diff, hunk)}
                disabled={disabled}
                className="diff-hunk-action rounded px-2 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {buttonLabel}
              </button>
            )}
          </span>
        </div>
        <div className="overflow-x-auto">
          <DiffLinesView lines={visible} />
        </div>
        {oversized && !expanded && (
          <button
            onClick={() => setExpanded(true)}
            className="diff-expand block w-full border-t px-2 py-1 text-center text-[11px]"
          >
            Show all {hunk.lines.length} lines ({hunk.lines.length - COLLAPSED_PREVIEW} hidden)
          </button>
        )}
      </div>
    );
  },
  // onApply is deliberately excluded: its identity changes every parent
  // render, but it only closes over stable setters/refs, so a "stale"
  // handler is behaviorally identical. Everything that affects output is
  // compared.
  (prev, next) =>
    prev.diff === next.diff &&
    prev.hunk === next.hunk &&
    prev.buttonLabel === next.buttonLabel &&
    prev.discardLabel === next.discardLabel &&
    prev.showButton === next.showButton &&
    prev.disabled === next.disabled,
);

/** The worktree's changes: a modal by default, or `embedded` as a hub
 * tab (fills its pane, no Close; keys only while `active`). */
export function DiffView({ worktree, onClose, embedded = false, active = true, treeSeq = 0 }: {
  worktree: Worktree;
  onClose?: () => void;
  /** In a hub: no toolbar — the hub's Git pill (GitPill) pulls, pushes and opens PRs. */
  embedded?: boolean;
  active?: boolean;
  /** Bumps when the Git pill asks for the git tree. */
  treeSeq?: number;
}) {
  const { workspace } = useWorkspace();
  const wsId = workspace.id;

  // Reviewing a diff is work: heartbeat this worktree while the view is open.
  useActivityBeacon(worktree.path);

  const [showTree, setShowTree] = useState(false);
  const [changesFiles, setChangesFiles] = useState<ChangeFile[]>([]);
  // Live checked-out branch. The row snapshot in `worktree.branch` can be
  // stale (the user may have switched branches in a terminal since the row
  // was fetched); the branches endpoint reports the truth.
  const [currentBranch, setCurrentBranch] = useState<string | null>(worktree.branch ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);

  const [stagedDiff, setStagedDiff] = useState<ParsedDiff | null>(null);
  const [unstagedDiff, setUnstagedDiff] = useState<ParsedDiff | null>(null);

  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRemoteOp, setPendingRemoteOp] = useState<'push' | 'pull' | null>(null);

  // The target branch picked in Create MR: the dialog is open for it.
  const [createMr, setCreateMr] = useState<string | null>(null);
  const [createdMr, setCreatedMr] = useState<MergeRequest | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Guards against out-of-order diff responses: every diff load bumps the
  // sequence and captures it; only the latest load may commit its results to
  // state. Without this, a slow fetch for a previously-selected file would
  // overwrite the currently-selected file's hunks — and hunk patches are
  // built from that state, so a user could stage a hunk from the wrong file.
  const loadSeqRef = useRef(0);

  async function loadList(): Promise<string[]> {
    try {
      const res = await api.worktrees.git.changes(wsId, worktree.path);
      setChangesFiles(res.files);
      return res.files.map((f) => f.path);
    } catch (e) {
      setError(errMessage(e));
      return [];
    }
  }

  async function loadDiffs(file: string | null) {
    const seq = ++loadSeqRef.current;
    if (!file) {
      setStagedDiff(null);
      setUnstagedDiff(null);
      return;
    }
    try {
      const [staged, unstaged] = await Promise.all([
        api.worktrees.git.diff(wsId, worktree.path, file, 'staged'),
        api.worktrees.git.diff(wsId, worktree.path, file, 'unstaged'),
      ]);
      if (seq !== loadSeqRef.current) return; // stale response for a superseded selection
      setStagedDiff(parseUnifiedDiff(staged.diff));
      setUnstagedDiff(parseUnifiedDiff(unstaged.diff));
    } catch (e) {
      if (seq !== loadSeqRef.current) return; // stale failure — a newer load owns the UI
      setError(errMessage(e));
    }
  }

  // The Git pill asked for the tree.
  useEffect(() => {
    if (treeSeq !== 0) setShowTree(true);
  }, [treeSeq]);
  // The Git pill pulled, pushed or refreshed this worktree: reload what's shown.
  const refresh = () => { setError(null); void refreshAll(); };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    const onChange = (e: Event) => { if ((e as CustomEvent<{ path: string }>).detail?.path === worktree.path) refreshRef.current(); };
    window.addEventListener(GIT_REFRESH_EVENT, onChange);
    return () => window.removeEventListener(GIT_REFRESH_EVENT, onChange);
  }, [worktree.path]);

  async function refreshAll() {
    const paths = await loadList();
    const current = selectedRef.current;
    const next = current && paths.includes(current) ? current : (paths[0] ?? null);
    selectedRef.current = next;
    setSelected(next);
    await loadDiffs(next);
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId, worktree.path]);

  useEffect(() => {
    api.worktrees.git
      .branches(wsId, worktree.path)
      .then((r) => setCurrentBranch(r.current ?? null))
      .catch(() => { /* keep the row's branch */ });
  }, [wsId, worktree.path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !active) return;
      if (reviewOpen) {
        // MrReviewModal is stacked above this modal and has its own Esc
        // listener that will also fire and call its onClose — both
        // converge on setReviewOpen(false), so the double-fire is harmless.
        // Esc belongs to the top layer only; don't fall through to onClose.
        setReviewOpen(false);
        return;
      }
      if (createMr) {
        setCreateMr(null);
        return;
      }
      // A tab is closed from its strip, not by Esc.
      if (!embedded) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, createMr, reviewOpen, embedded, active]);

  // ↑/↓ walk the file list in its visual order (staged section before
  // unstaged; a partially staged file appears in both but is visited once).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !active) return;
      // The stacked review modal has its own ↑/↓ for its files.
      if (showTree || reviewOpen) return;
      // Typing in the commit message / search inputs keeps native caret keys.
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      const paths = [
        ...new Set(
          [
            ...changesFiles.filter((f) => f.staged !== 'none'),
            ...changesFiles.filter((f) => f.staged !== 'full'),
          ].map((f) => f.path),
        ),
      ];
      if (paths.length === 0) return;
      e.preventDefault();
      const idx = paths.indexOf(selectedRef.current ?? '');
      const next =
        e.key === 'ArrowDown'
          ? paths[Math.min(idx + 1, paths.length - 1)]!
          : paths[Math.max(idx - 1, 0)]!;
      if (next === selectedRef.current) return;
      selectFile(next);
      document
        .querySelector(`[data-file-row="${CSS.escape(next)}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changesFiles, showTree, reviewOpen, active]);

  function selectFile(path: string) {
    selectedRef.current = path;
    setSelected(path);
    void loadDiffs(path);
  }

  async function runOp(op: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await op();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const runFileOp = (op: () => Promise<void>) => runOp(async () => { await op(); await refreshAll(); });

  const onStageFile = (f: ChangeFile) => runFileOp(() => api.worktrees.git.stage(wsId, worktree.path, f.path));
  const onUnstageFile = (f: ChangeFile) => runFileOp(() => api.worktrees.git.unstage(wsId, worktree.path, f.path));

  const onStageAll = () => runFileOp(() => api.worktrees.git.stageAll(wsId, worktree.path));
  const onUnstageAll = () => runFileOp(() => api.worktrees.git.unstageAll(wsId, worktree.path));

  function onDiscardAll() {
    const ok = window.confirm(
      'Discard ALL unstaged changes and delete untracked files? Staged changes are kept. This cannot be undone.',
    );
    if (!ok) return;
    void runFileOp(() => api.worktrees.git.discardAll(wsId, worktree.path));
  }

  function onDiscardFile(f: ChangeFile) {
    const what = f.untracked ? `Delete untracked ${f.path}?` : `Discard changes in ${f.path}?`;
    if (!window.confirm(`${what} This cannot be undone.`)) return;
    void runFileOp(() => api.worktrees.git.discard(wsId, worktree.path, f.path));
  }

  // The patch no longer applies: the file moved on, so show it as it is now.
  const runHunkOp = (op: () => Promise<void>) => runFileOp(async () => {
    try {
      await op();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'VALIDATION') await refreshAll();
      throw e;
    }
  });

  const onApplyHunk = (diff: ParsedDiff, hunk: DiffHunk, reverse: boolean) =>
    runHunkOp(() => api.worktrees.git.applyHunk(wsId, worktree.path, hunkPatch(diff, hunk), reverse));

  function onDiscardHunk(diff: ParsedDiff, hunk: DiffHunk) {
    if (!window.confirm('Discard this hunk from the working tree? This cannot be undone.')) return;
    void runHunkOp(() => api.worktrees.git.discardHunk(wsId, worktree.path, hunkPatch(diff, hunk)));
  }

  async function runRemoteOp(kind: 'push' | 'pull', remote: string) {
    const [doing, done] = kind === 'push' ? ['Pushing to', 'Pushed to'] : ['Pulling from', 'Pulled from'];
    setBusy(true);
    setPendingRemoteOp(kind);
    setError(null);
    setNotice(`${doing} ${remote}…`);
    try {
      const res = await api.worktrees.git[kind](wsId, worktree.path, remote);
      setNotice(`${done} ${remote}${res.output ? ` — ${res.output.split('\n')[0]}` : ''}`);
      announceGitChange(worktree.path);
    } catch (e) {
      setNotice(null);
      setError(errMessage(e));
    } finally {
      setPendingRemoteOp(null);
      setBusy(false);
    }
  }

  // Reloads through the announcement, which also updates the Git pill's counts.
  const onCommit = () => runOp(async () => {
    await api.worktrees.git.commit(wsId, worktree.path, commitMsg);
    setCommitMsg('');
    announceGitChange(worktree.path);
  });

  const stagedList = changesFiles.filter((f) => f.staged !== 'none');
  const unstagedList = changesFiles.filter((f) => f.staged !== 'full');
  const sectionBtn =
    'flex h-5 w-5 shrink-0 items-center justify-center rounded text-[12px] leading-none text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-30';
  const selectedChangeFile = changesFiles.find((f) => f.path === selected) ?? null;
  // `||`, not `??`: the main checkout is adopted with an empty ticketId.
  const label = worktree.meta?.ticketId || worktree.path.split('/').pop();
  const showHunkButtons = !!selectedChangeFile && !selectedChangeFile.untracked;

  function renderChangeRow(f: ChangeFile, section: 'staged' | 'unstaged') {
    const { dir, base } = splitPath(f.path);
    const isSelected = selected === f.path;
    const iconBtn =
      'flex h-5 w-5 shrink-0 items-center justify-center rounded text-[13px] leading-none opacity-0 transition group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30';
    return (
      <div
        key={`${section}:${f.path}`}
        data-file-row={f.path}
        onClick={() => selectFile(f.path)}
        className={`group flex cursor-pointer items-center gap-2 px-2 py-1.5 text-xs ${
          isSelected ? 'bg-zinc-800' : 'hover:bg-zinc-900'
        }`}
      >
        <span
          className={`w-3 shrink-0 text-center font-mono text-[10px] font-bold ${STATUS_CHIP[f.status] ?? 'text-zinc-400'}`}
        >
          {f.status}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {f.renamedFrom && <span className="text-zinc-600">{f.renamedFrom} → </span>}
          <span className="text-zinc-500">{dir}</span>
          <span className="text-zinc-100">{base}</span>
        </span>
        {section === 'unstaged' ? (
          <>
            <button
              aria-label={`Discard ${f.path}`}
              title={f.untracked ? 'Delete file' : 'Discard changes'}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                onDiscardFile(f);
              }}
              className={`${iconBtn} text-zinc-500 hover:bg-red-900/50 hover:text-red-300`}
            >
              <DiscardIcon size={12} />
            </button>
            <button
              aria-label={`Stage ${f.path}`}
              title="Stage file"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void onStageFile(f);
              }}
              className={`${iconBtn} text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100`}
            >
              <PlusIcon size={12} />
            </button>
          </>
        ) : (
          <button
            aria-label={`Unstage ${f.path}`}
            title="Unstage file"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              void onUnstageFile(f);
            }}
            className={`${iconBtn} text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100`}
          >
            <MinusIcon size={12} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={embedded ? 'h-full w-full' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4'} onMouseDown={embedded ? undefined : (e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        className={embedded
          // In a pane: the pane card's own background, no darker box inside it.
          ? 'diff-view relative flex h-full w-full flex-col overflow-hidden'
          : 'diff-view relative flex h-[85vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-2xl'}
      >
        {createMr && (
          <CreateMrDialog
            wsId={wsId}
            worktreePath={worktree.path}
            branch={currentBranch}
            target={createMr}
            initialTitle={worktree.meta?.ticketId && worktree.meta?.title ? `${worktree.meta.ticketId}: ${worktree.meta.title}` : (currentBranch ?? '')}
            onClose={() => setCreateMr(null)}
            onCreated={(mr) => {
              setError(null);
              setNotice(`Created ${mr.provider === 'github' ? '#' : '!'}${mr.number} → ${createMr}`);
              setCreatedMr(mr);
            }}
          />
        )}
        {embedded ? (showTree && (
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-zinc-800/80 px-3 text-[11px] text-zinc-400">
            <span className="text-zinc-200">Git tree</span>
            <span className="flex-1" />
            <button onClick={() => setShowTree(false)} className="rounded px-1.5 py-0.5 hover:bg-white/[0.06] hover:text-zinc-100">Back to changes</button>
          </div>
        )) : (
        <div className="flex items-center gap-2 border-b border-zinc-800/80 px-3 py-1 text-sm text-zinc-200">
          {/* Identity, not navigation: the worktree's name and its branch. */}
          <div className="flex min-w-0 max-w-[55%] items-center gap-2">
            <span className="truncate font-mono text-zinc-100" title={label}>{label}</span>
            {currentBranch && currentBranch !== label && (
              <span
                className="hidden min-w-0 items-center gap-1 rounded border border-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-400 lg:inline-flex"
                title={`Branch: ${currentBranch}`}
              >
                <BranchGlyph />
                <span className="truncate">{currentBranch}</span>
              </span>
            )}
          </div>
          <span className="flex-1" />
          <button
            onClick={() => setShowTree((p) => !p)}
            title="Git tree"
            aria-label="Git tree"
            className={`inline-flex h-7 shrink-0 items-center rounded-md px-2.5 ${
              showTree ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
            }`}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="5" cy="6" r="3" />
              <path d="M5 9v6" />
              <circle cx="5" cy="18" r="3" />
              <path d="M12 3v18" />
              <circle cx="19" cy="6" r="3" />
              <path d="M16 15.7A9 9 0 0 0 19 9" />
            </svg>
          </button>
          <RemoteMenu
            label="Create MR"
            menuTitle={`Create MR from ${currentBranch ?? 'current branch'} into`}
            icon={
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="fill-current">
                <path
                  fillRule="evenodd"
                  d="M10,0 L10,2.60002 C12.2108812,3.04881281 13.8920863,4.95644867 13.9950026,7.27443311 L14,7.5 L14,11.2676 C14.5978,11.6134 15,12.2597 15,13 C15,14.1046 14.1046,15 13,15 C11.8954,15 11,14.1046 11,13 C11,12.3166462 11.342703,11.713387 11.8656124,11.3526403 L12,11.2676 L12,7.5 C12,6.259091 11.246593,5.19415145 10.1722389,4.73766702 L10,4.67071 L10,7 L6,3.5 L10,0 Z M3,1 C4.10457,1 5,1.89543 5,3 C5,3.68333538 4.65729704,4.28663574 4.13438762,4.6473967 L4,4.73244 L4,11.2676 C4.5978,11.6134 5,12.2597 5,13 C5,14.1046 4.10457,15 3,15 C1.89543,15 1,14.1046 1,13 C1,12.3166462 1.34270296,11.713387 1.86561238,11.3526403 L2,11.2676 L2,4.73244 C1.4022,4.38663 1,3.74028 1,3 C1,1.89543 1.89543,1 3,1 Z"
                />
              </svg>
            }
            disabled={busy}
            pending={false}
            searchable
            loadItems={() =>
              api.worktrees.git.branches(wsId, worktree.path).then((r) => {
                const cur = r.current ?? currentBranch;
                setCurrentBranch(r.current ?? null);
                const targets = r.branches
                  .filter((b) => b.startsWith('origin/'))
                  .map((b) => b.slice('origin/'.length));
                const unique = [...new Set(targets)];
                return unique.filter((b) => b !== cur);
              })
            }
            onPick={setCreateMr}
          />
          <RemoteMenu
            label="Push"
            menuTitle="Push to"
            icon="↑"
            disabled={busy}
            pending={pendingRemoteOp === 'push'}
            loadItems={() => api.worktrees.git.remotes(wsId, worktree.path).then((r) => r.remotes)}
            onPick={(r) => void runRemoteOp('push', r)}
          />
          <RemoteMenu
            label="Pull"
            menuTitle={`Pull into ${currentBranch ?? 'current branch'} from`}
            icon="↓"
            disabled={busy}
            pending={pendingRemoteOp === 'pull'}
            searchable
            loadItems={() =>
              api.worktrees.git
                .branches(wsId, worktree.path)
                .then((r) => r.branches.filter((b) => b !== (r.current ?? currentBranch)))
            }
            onPick={(r) => void runRemoteOp('pull', r)}
          />
          <button
            className="shrink-0 rounded-md px-2.5 py-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
            onClick={refresh}
            title="Refresh"
            aria-label="Refresh"
          >
            ↻
          </button>
          <button
            className="shrink-0 rounded-md px-2.5 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
            onClick={onClose}
          >
            Close (Esc)
          </button>
        </div>
        )}

        {showTree ? (
          <GitTreePanel worktreePath={worktree.path} />
        ) : (
        <div className="flex min-h-0 flex-1">
          <div className="w-72 shrink-0 overflow-y-auto border-r border-zinc-800">
            {changesFiles.length === 0 && <div className="p-3 text-xs text-zinc-600">No changes</div>}
            {stagedList.length > 0 && (
              <div className="flex items-center justify-between px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                <span>Staged Changes ({stagedList.length})</span>
                <button
                  aria-label="Unstage all"
                  title="Unstage all files"
                  disabled={busy}
                  onClick={() => void onUnstageAll()}
                  className={sectionBtn}
                >
                  <MinusIcon size={12} />
                </button>
              </div>
            )}
            {stagedList.map((f) => renderChangeRow(f, 'staged'))}
            {unstagedList.length > 0 && (
              <div className="flex items-center justify-between px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                <span>Changes ({unstagedList.length})</span>
                <span className="flex items-center">
                  <button
                    aria-label="Discard all"
                    title="Discard all changes (deletes untracked files)"
                    disabled={busy}
                    onClick={onDiscardAll}
                    className={`${sectionBtn} hover:bg-red-900/50 hover:text-red-300`}
                  >
                    <DiscardIcon size={12} />
                  </button>
                  <button
                    aria-label="Stage all"
                    title="Stage all files"
                    disabled={busy}
                    onClick={() => void onStageAll()}
                    className={sectionBtn}
                  >
                    <PlusIcon size={12} />
                  </button>
                </span>
              </div>
            )}
            {unstagedList.map((f) => renderChangeRow(f, 'unstaged'))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {error && (
              <div className="border-b border-red-900 bg-red-950/60 px-3 py-2 text-xs text-red-200">{error}</div>
            )}
            {notice && (
              <div className="flex items-center justify-between gap-2 border-b border-emerald-900 bg-emerald-950/50 px-3 py-2 text-xs text-emerald-200">
                <span>{notice}</span>
                {createdMr && (
                  <button
                    onClick={() => setReviewOpen(true)}
                    className="shrink-0 rounded bg-emerald-800/60 px-2 py-0.5 text-emerald-100 hover:bg-emerald-700/60"
                  >
                    Open review
                  </button>
                )}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-auto p-2">
              {stagedDiff && (stagedDiff.binary || stagedDiff.hunks.length > 0) && (
                <div className="mb-4">
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    Staged
                  </div>
                  {stagedDiff.binary ? (
                    <div className="text-xs text-zinc-500">Binary file — no preview</div>
                  ) : (
                    stagedDiff.hunks.map((h, i) => (
                      <HunkBlock
                        key={i}
                        diff={stagedDiff}
                        hunk={h}
                        buttonLabel="Unstage hunk"
                        showButton={showHunkButtons}
                        disabled={busy}
                        onApply={(d, hk) => onApplyHunk(d, hk, true)}
                      />
                    ))
                  )}
                </div>
              )}
              {unstagedDiff && (unstagedDiff.binary || unstagedDiff.hunks.length > 0) && (
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    Unstaged
                  </div>
                  {unstagedDiff.binary ? (
                    <div className="text-xs text-zinc-500">Binary file — no preview</div>
                  ) : (
                    unstagedDiff.hunks.map((h, i) => (
                      <HunkBlock
                        key={i}
                        diff={unstagedDiff}
                        hunk={h}
                        buttonLabel="Stage hunk"
                        showButton={showHunkButtons}
                        disabled={busy}
                        onApply={(d, hk) => onApplyHunk(d, hk, false)}
                        discardLabel="Discard hunk"
                        onDiscard={onDiscardHunk}
                      />
                    ))
                  )}
                </div>
              )}
              {selected &&
                !stagedDiff?.binary &&
                !unstagedDiff?.binary &&
                !(stagedDiff?.hunks.length || unstagedDiff?.hunks.length) && (
                  <div className="text-xs text-zinc-600">No changes to show</div>
                )}
            </div>

            <div className="flex items-end gap-2 border-t border-zinc-800 p-2">
              <textarea
                rows={2}
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder="Commit message"
                className="flex-1 resize-none rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-600"
              />
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-[11px] text-zinc-500">{stagedList.length} files staged</span>
                <button
                  onClick={() => void onCommit()}
                  disabled={busy || !commitMsg.trim() || stagedList.length === 0}
                  className="rounded bg-emerald-700 px-3 py-1 text-xs text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Commit
                </button>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
      {createdMr && reviewOpen && (
        <MrReviewModal worktree={worktree} mr={createdMr} onClose={() => setReviewOpen(false)} />
      )}
    </div>
  );
}
