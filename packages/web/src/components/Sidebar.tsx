import { SidebarToggleButton, TITLE_BAR_HEIGHT, TrafficLightsSpacer, useInsetTitleBar } from './SidebarToggle';
import { useEffect, useRef, useState } from 'react';
import type { AttentionNeed, FocusTicket, RemoteWorktree, RunnerStatus, WorkspaceAttention } from '../api';
import { needCount, needText } from '../hooks/needsYou';
import type { MergeRequest, RepoConfig, Workspace, Worktree } from '../types';
import { useResizableWidth } from '../hooks/resizableWidth';
import { useSpaceNeighbors } from '../hooks/spaceNeighbors';
import { useSpaceShortcut } from '../hooks/spaceShortcut';
import { useWorkspace } from '../hooks/useWorkspace';
import { SidebarBody } from './sidebar/SidebarBody';
import type { OpenWorktree } from './sidebar/WorktreeRowItem';
import { SpaceCarousel, type CarouselPane, type SpaceCarouselHandle } from './sidebar/SpaceCarousel';
import { SpaceDots } from './sidebar/SpaceDots';
import { SidebarNav } from './sidebar/SidebarNav';
import { UpdateFooter, type UpdateFooterProps } from './UpdateFooter';

export type AddRepoAnchor = { left: number; right: number; bottom: number };

/**
 * One view left. 'active' used to list running dev servers on their own page —
 * dead most of the time, since the signal it carried (a running server, an
 * agent at work) already lives directly on the worktree rows.
 */
export type SidebarView = { kind: 'worktrees' } | { kind: 'reviews' } | { kind: 'usage' };

export type Props = {
  repos: RepoConfig[];
  worktrees: Worktree[];
  selected: SidebarView | null;
  onSelect: (view: SidebarView) => void;
  onOpenSettings: () => void;
  /** The running-dev-servers chip, beside Usage in the bottom bar (hidden at zero). */
  running?: React.ReactNode;
  onCollapse: () => void;
  /** Collapsed: it stays built, only hidden, so showing it again is one frame
   *  (no remount), and its shortcuts stand down. */
  hidden?: boolean;
  onAddRepo: (anchor?: AddRepoAnchor) => void;
  onOpenWorktree: OpenWorktree;
  onOpenMr?: (w: Worktree, mr: MergeRequest) => void;
  /** Opens diff & commit for a worktree — the hover card's Changes action. */
  onOpenDiff?: (w: Worktree) => void;
  activeWorktreePath: string | null;
  /** New worktree with the repo still to pick (toolbar button); the empty Focus passes its ticket. */
  onNewWorktree: (ticket?: FocusTicket) => void;
  /** New worktree in this repo, in no Focus (a repo heading's +). */
  onNewWorktreeIn?: (repoId: string) => void;
  onWorktreeSettings: (w: Worktree) => void;
  /** Settings › Projects › the worktree's project (a repo id). */
  onProjectSettings?: (repoId: string) => void;
  onDeleteWorktree: (w: Worktree) => void;
  update: UpdateFooterProps;
  /** Worktrees living on runners, shown under the repo they belong to. */
  remoteWorktrees?: RemoteWorktree[];
  runnerStatuses?: RunnerStatus[];
  /** True until the first runner-worktree fetch for this space settles. */
  remoteLoading?: boolean;
  onOpenRemoteWorktree?: (w: RemoteWorktree, mode?: 'files') => void;
  onDeleteRemoteWorktree?: (w: RemoteWorktree) => void;
  onRebuildSandbox?: (w: RemoteWorktree) => void;
  /** A workspace switch the server refused — shown on the dashboard's banner. */
  onSwitchError?: (message: string) => void;
  /** Who needs you in every workspace: the switcher's counts and list. */
  attention?: WorkspaceAttention[];
  onOpenNeed?: (wsId: string, need: AttentionNeed) => void;
};

/** How many agents need you, in the amber every "needs you" mark uses. */
function NeedCount({ n }: { n: number }) {
  return (
    <span aria-hidden className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-400/15 px-1 text-[11px] font-medium tabular-nums text-amber-400">{n}</span>
  );
}

function WorkspaceSwitcher({
  active,
  workspaces,
  onSelect,
  attention = [],
  onOpenNeed,
}: {
  attention?: WorkspaceAttention[];
  onOpenNeed?: (wsId: string, need: AttentionNeed) => void;
  active: Workspace;
  workspaces: Workspace[];
  /** A pick from the list or the dots: the dots slide the carousel to a neighbour. */
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const needsIn = (id: string) => attention.find((a) => a.id === id)?.needs.length ?? 0;
  const needs = attention.flatMap((ws) => ws.needs.map((need) => ({ ws, need })));

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative flex min-w-0 items-center">
      <button
        type="button"
        aria-label={`Switch workspace, current: ${active.name}${needs.length ? `, ${needCount(needs.length)}` : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`group flex h-8 min-w-0 items-center gap-2 rounded-[10px] pl-1.5 pr-1 text-left transition-colors hover:bg-white/[0.06] ${open ? 'bg-white/[0.06]' : ''}`}
      >
        {/* A tinted tile, like a tab's icon on the right. */}
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[10px] font-semibold uppercase text-zinc-200 ring-1 ring-inset ring-white/10"
          style={{ backgroundColor: `color-mix(in srgb, ${active.color} 28%, transparent)` }}
        >
          {active.icon.slice(0, 2)}
        </span>
        <span data-testid="space-name" className="truncate text-[14px] font-medium text-zinc-100">
          {active.name}
        </span>
        {needs.length > 0 && <NeedCount n={needs.length} />}
        {/* One dropdown button: the chevron sits inside it, next to the name. */}
        <span aria-hidden data-testid="space-chevron"
          className={`flex h-5 w-4 shrink-0 items-center justify-center text-zinc-500 transition-transform group-hover:text-zinc-300 ${open ? 'rotate-180' : ''}`}>
          <svg width="12" height="12" viewBox="0 0 12 12">
            <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Workspaces"
          className="surface-pop absolute left-0 top-full z-40 mt-1 w-64 rounded-[13px] p-1"
        >
          {needs.length > 0 && (
            <div role="group" aria-label="Needs you" className="mb-1 max-h-60 overflow-y-auto border-b border-zinc-800 pb-1">
              <div aria-hidden className="px-2 pb-0.5 pt-1 text-[11px] text-zinc-500">Needs you</div>
              {needs.map(({ ws, need }) => (
                <button
                  key={`${ws.id}:${need.agentId}`}
                  type="button"
                  role="menuitem"
                  title={`${need.name} ${needText(need)}`}
                  onClick={() => { setOpen(false); onOpenNeed?.(ws.id, need); }}
                  className="flex w-full flex-col rounded-[10px] px-2 py-1 text-left hover:bg-white/[0.04]"
                >
                  <span className="w-full truncate text-[13px] text-zinc-200">{ws.name} · {need.worktreeName}</span>
                  <span className="w-full truncate text-[11px] text-amber-400/90">{need.name} {needText(need)}</span>
                </button>
              ))}
            </div>
          )}
          {workspaces.map((workspace) => {
            const waiting = needsIn(workspace.id);
            const selected = workspace.id === active.id;
            return (
              <button
                key={workspace.id}
                type="button"
                role="menuitem"
                aria-current={selected ? 'true' : undefined}
                aria-label={waiting ? `${workspace.name}, ${needCount(waiting)}` : undefined}
                onClick={() => {
                  setOpen(false);
                  onSelect(workspace.id);
                }}
                className={`flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[13px] ${
                  selected ? 'tab-pill text-zinc-100' : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <span
                  aria-hidden
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[10px] font-semibold text-zinc-200 ring-1 ring-inset ring-white/10"
                  style={{ backgroundColor: `color-mix(in srgb, ${workspace.color} 28%, transparent)` }}
                >
                  {workspace.icon.slice(0, 2)}
                </span>
                <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                {waiting > 0 && <NeedCount n={waiting} />}
                {selected && <span className="text-xs text-emerald-400">✓</span>}
              </button>
            );
          })}
          {/* Where this space sits among the others, and the chord that walks them. */}
          {workspaces.length > 1 && (
            <div data-testid="space-dots-row" className="mt-1 flex items-center gap-2 border-t border-zinc-800 px-2 pb-0.5 pt-1.5">
              <div className="min-w-0 flex-1">
                <SpaceDots spaces={workspaces} activeId={active.id} onSelect={(id) => { setOpen(false); onSelect(id); }} />
              </div>
              <span className="shrink-0 font-mono text-[11px] text-zinc-600">⌘⇧← →</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Sidebar({
  repos, worktrees, selected, onSelect, onOpenSettings, running,
  onCollapse, hidden = false, onAddRepo, onOpenWorktree,
  activeWorktreePath, onNewWorktree, onNewWorktreeIn, onWorktreeSettings, onProjectSettings, onDeleteWorktree, update,
  remoteWorktrees = [], runnerStatuses = [], remoteLoading = false, onOpenRemoteWorktree, onDeleteRemoteWorktree, onRebuildSandbox,
  onOpenMr,
  onOpenDiff,
  onSwitchError,
  attention,
  onOpenNeed,
}: Props) {
  const { workspace, allWorkspaces, switchTo } = useWorkspace();
  // Drag the right edge to resize; pointer capture keeps the drag alive over
  // an embed, and the edge follows the cursor so it rarely strays
  // onto a native preview view. 288 = the old fixed w-72.
  const { width, resizing, handleProps } = useResizableWidth({
    storageKey: 'strado.sidebarWidth', min: 220, max: 480, fallback: 288, edge: 'right',
  });

  const { prev, next } = useSpaceNeighbors(allWorkspaces, workspace.id);
  const carousel = useRef<SpaceCarouselHandle>(null);

  // Everything the body needs except the data: the active pane gets the live
  // props, a neighbour pane gets its snapshot.
  const bodyProps = {
    onAddRepo,
    onOpenWorktree, onOpenMr, onOpenDiff, activeWorktreePath, onNewWorktree, onNewWorktreeIn, onWorktreeSettings, onProjectSettings, onDeleteWorktree,
    // Dashboard's switch-error handler is its generic error banner.
    onError: onSwitchError,
  };
  // A neighbour's snapshot is local-only, so it shows no runner rows — those
  // appear when you land on that space.
  const snapshotPane = (wsId: string, data: { repos: RepoConfig[]; worktrees: Worktree[] } | null) => (
    <SidebarBody
      {...bodyProps}
      wsId={wsId}
      repos={data?.repos ?? []}
      worktrees={data?.worktrees ?? []}
      remoteWorktrees={[]}
      runnerStatuses={[]}
      isActivePane={false}
    />
  );

  const panes: CarouselPane[] = [];
  if (prev) panes.push({ id: prev.space.id, content: snapshotPane(prev.space.id, prev.data) });
  const centerIndex = panes.length;
  panes.push({
    id: workspace.id,
    content: (
      <SidebarBody
        isActivePane={!hidden}
        isCurrent
        {...bodyProps}
        wsId={workspace.id}
        repos={repos}
        worktrees={worktrees}
        remoteWorktrees={remoteWorktrees}
        runnerStatuses={runnerStatuses}
        remoteLoading={remoteLoading}
        onOpenRemoteWorktree={onOpenRemoteWorktree}
        onDeleteRemoteWorktree={onDeleteRemoteWorktree}
        onRebuildSandbox={onRebuildSandbox}
      />
    ),
  });
  if (next) panes.push({ id: next.space.id, content: snapshotPane(next.space.id, next.data) });

  // The carousel has already moved the track by the time this runs, and the
  // pane it left behind is inert — so a switch that fails has to put the track
  // back and say so, not disappear into a floating promise.
  const commitSpace = async (id: string) => {
    try {
      await switchTo(id);
    } catch (e) {
      carousel.current?.reseat();
      onSwitchError?.(`Could not switch to that workspace: ${(e as Error).message}`);
    }
  };

  // A dot for a neighbour animates the carousel, which commits when it lands.
  // Any space further away has no pane to slide, so it switches straight over.
  const selectSpace = (id: string) => {
    if (id === workspace.id) return;
    if (prev && id === prev.space.id) { carousel.current?.goTo(-1); return; }
    if (next && id === next.space.id) { carousel.current?.goTo(1); return; }
    void commitSpace(id);
  };

  useSpaceShortcut((dir) => carousel.current?.goTo(dir), !hidden);
  const insetTitleBar = useInsetTitleBar();

  return (
    // On the app canvas, like the panes: no edge of its own, so its cards float
    // on the same ground as the pane cards across the gutter.
    // Collapsed, it is parked off-screen, out of the flow and invisible, not
    // display:none: its layout stays computed, so showing it again is a move,
    // not a fresh layout of the whole tree (one frame, like Warp).
    <aside data-testid="sidebar" aria-hidden={hidden || undefined}
      className={`${hidden ? 'invisible fixed -left-[200vw] top-0' : 'relative'} flex h-screen shrink-0 flex-col bg-zinc-950`} style={{ width }}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        className={`absolute inset-y-0 -right-0.5 z-20 w-1.5 cursor-col-resize ${resizing ? 'bg-sky-500/50' : 'hover:bg-sky-500/30'}`}
        {...handleProps}
      />
      {insetTitleBar ? (
        // macOS: one row — the traffic lights (no native title bar), the space
        // switcher, then « at the far right. The row's blank parts drag the window.
        // The switcher is only as wide as its name, so the rest of the row drags too.
        <div className="app-drag flex shrink-0 items-center gap-1 pl-2 pr-3"
          style={{ height: TITLE_BAR_HEIGHT }}>
          <TrafficLightsSpacer />
          <div className="min-w-0 flex-1 [&>div>button]:w-auto [&>div>button]:max-w-full">
            <WorkspaceSwitcher active={workspace} workspaces={allWorkspaces} onSelect={selectSpace} attention={attention} onOpenNeed={onOpenNeed} />
          </div>
          <SidebarToggleButton open onClick={onCollapse} />
        </div>
      ) : (
        // One row at the tab bar's height, so the two headers line up.
        <div className="flex shrink-0 items-center gap-1 pl-2 pr-3" style={{ height: TITLE_BAR_HEIGHT }}>
          <div className="min-w-0 flex-1">
            <WorkspaceSwitcher active={workspace} workspaces={allWorkspaces} onSelect={selectSpace} attention={attention} onOpenNeed={onOpenNeed} />
          </div>
          <SidebarToggleButton open onClick={onCollapse} />
        </div>
      )}

      <SpaceCarousel
        ref={carousel}
        panes={panes}
        centerIndex={centerIndex}
        onCommit={(id) => { void commitSpace(id); }}
      />

      {/* The page icons in one glass bar, its bottom on the Dock's line. */}
      <div className="flex flex-col gap-1.5 px-2 pb-2 pt-1.5">
        <UpdateFooter {...update} />
        <SidebarNav selected={selected} onSelect={onSelect} onOpenSettings={onOpenSettings} running={running} wsId={workspace?.id} />
      </div>
    </aside>
  );
}
