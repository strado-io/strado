// One space's sidebar pane: every Focus as an accordion (FocusList), then the
// worktrees in no Focus under their repo (LooseWorktrees). A Focus is an
// optional folder: with none, the pane is just the repos.
import { useEffect, useRef, useState } from 'react';
import type { Focus, FocusTicket, RemoteWorktree, RunnerStatus } from '../../api';
import type { MergeRequest, RepoConfig, Worktree } from '../../types';
import { useMrSummaries } from '../../hooks/mrSummaries';
import { sessionChips } from '../../hooks/sessions';
import { useBrowserTabs } from '../../hooks/browserTabs';
import { useCapabilities } from '../../hooks/capabilities';
import { openInEditor, useEditors } from '../../hooks/editors';
import type { AddRepoAnchor } from '../Sidebar';
import { cardLines, worktreeLabel } from './labels';
import { WorktreeCard } from './WorktreeCard';
import { SessionAvatarStack } from './sessionAvatars';
import { readWorktreeLru } from '../../lib/worktreeLru';
import { ticketRef, useTickets } from '../../hooks/tickets';
import { WorktreeRowItem, type OpenWorktree, type WorktreeRowItemProps } from './WorktreeRowItem';
import { HoverActions, Menu, MenuPopover, MergeRequestBadge, agentWaiting, agentWorking, diffBadge, isRunning, type MenuItem } from './rowBits';
import { useFocuses } from '../../hooks/useFocuses';
import { NEW_FOCUS_EVENT } from '../../hooks/focusShortcut';
import { FocusList, type FocusFilter } from './FocusList';
import { LooseWorktrees, type LooseGroup } from './LooseWorktrees';
import { SidebarToolbar } from './SidebarToolbar';
import { dragSource, useDropTarget, type WorktreeDrag } from './worktreeDrag';
import { PlusIcon } from '../hub/icons';
import { FocusComposer, type AgentMode } from '../focus/FocusComposer';
import { createJarvisServerPort } from '../../lib/jarvis/serverPort';
import { AddWorktreesDialog } from '../focus/AddWorktreesDialog';
import { AddToFocusDialog } from '../focus/AddToFocusDialog';
export { BranchIcon, RepoIcon, type MenuItem } from './rowBits';
import { shortRelativeTime } from '../../lib/relativeTime';
import { localPinId, remotePinId } from './pinIds';

/** Waiting outranks working: it is the one that needs the person. */
const agentState = (w: Worktree) => (agentWaiting(w) ? 'waiting' : agentWorking(w) ? 'working' : null);

export type SidebarBodyProps = {
  wsId: string;
  repos: RepoConfig[];
  worktrees: Worktree[];
  remoteWorktrees: RemoteWorktree[];
  runnerStatuses: RunnerStatus[];
  onAddRepo: (anchor?: AddRepoAnchor) => void;
  onOpenWorktree: OpenWorktree;
  /** Opens the diff & commit modal for a worktree (hover-card quick action). */
  onOpenDiff?: (w: Worktree) => void;
  onOpenMr?: (w: Worktree, mr: MergeRequest) => void;
  activeWorktreePath: string | null;
  /** New worktree with the repo still to pick (toolbar and blank-space menu); the empty Focus passes its ticket. */
  onNewWorktree: (ticket?: FocusTicket) => void;
  /** New worktree in this repo, in no Focus (a repo heading's +). */
  onNewWorktreeIn?: (repoId: string) => void;
  onWorktreeSettings: (w: Worktree) => void;
  /** Settings › Projects › the worktree's project (a repo id). */
  onProjectSettings?: (repoId: string) => void;
  onDeleteWorktree: (w: Worktree) => void;
  onOpenRemoteWorktree?: (w: RemoteWorktree, mode?: 'files') => void;
  onDeleteRemoteWorktree?: (w: RemoteWorktree) => void;
  onRebuildSandbox?: (w: RemoteWorktree) => void;
  /** True until the first runner-worktree fetch for this space settles. */
  remoteLoading?: boolean;
  /** Surfaces a failed change in the dashboard's error banner. */
  onError?: (message: string) => void;
  /** False for a neighbour space's pane in the carousel: it shows, but does not answer global events. */
  isActivePane?: boolean;
  /** The open workspace's pane, shown or not: it answers "new Focus" even while the sidebar is hidden. */
  isCurrent?: boolean;
};

type DragProps = Pick<WorktreeRowItemProps, 'picked' | 'onPick'> & {
  drag: () => WorktreeDrag;
  accepts: (d: WorktreeDrag) => boolean;
  onDropped: (d: WorktreeDrag) => void;
};
/** A card you can pick, drag, and (loose) drop another card on. */
function SidebarRow({ drag, accepts, onDropped, ...row }: Omit<WorktreeRowItemProps, 'drag' | 'drop'> & DragProps) {
  const drop = useDropTarget(accepts, onDropped);
  return <WorktreeRowItem {...row} drag={dragSource(drag)} drop={drop} />;
}

/**
 * A worktree on a runner. Rendered in the same list as local ones because
 * that adjacency is the point — but always badged with the machine, because
 * where it runs decides what it can see.
 */
function RemoteRow({ w, repoName, reachable, activeRow, onRemove, removeLabel = 'Remove from focus', onOpenRemoteWorktree, onDeleteRemoteWorktree, onRebuildSandbox, onContextMenu, extraItems = [], extraOnly = false, rowProps }: {
w: RemoteWorktree;
/** The repo it belongs to, for the card's first line. */
repoName?: string;
reachable: boolean;
activeRow: boolean;
/** Takes the row out of the Focus; the worktree itself is untouched. */
onRemove?: () => void;
removeLabel?: string;
onOpenRemoteWorktree?: (w: RemoteWorktree, mode?: 'files') => void;
onDeleteRemoteWorktree?: (w: RemoteWorktree) => void;
/** Retry a failed sandbox build; offered only when the row runs unsandboxed on a sandboxing runner. */
onRebuildSandbox?: (w: RemoteWorktree) => void;
/** Right-click: the row's menu at the cursor. */
onContextMenu?: (e: React.MouseEvent, items: MenuItem[]) => void;
/** Put it in a Focus: first in its menu. */
extraItems?: MenuItem[];
/** Several cards are picked: the menu is only what acts on all of them. */
extraOnly?: boolean;
/** Picking and dragging. */
rowProps: DragProps;
}) {
  const chips = sessionChips([w as unknown as Worktree]);
  // A worktree appears once, so a loose row keeps the plain id; a member is prefixed.
  const testIdSuffix = `${w.runnerId}:${w.path}`;
  const label = w.branch ?? w.name;
  // The one state worth flagging: this runner isolates worktrees, this one
  // isn't — its agents run straight on the box. Silent fallback was the bug.
  const unsandboxed = w.sandbox === 'fallback';
  const menuItems: MenuItem[] = rowProps.picked && extraOnly ? extraItems : [
    ...extraItems,
    ...(onRemove ? [{ text: removeLabel, onClick: onRemove }] : []),
    ...(unsandboxed && onRebuildSandbox ? [{ text: 'Rebuild sandbox', onClick: () => onRebuildSandbox(w) }] : []),
    ...(!w.isRepoRoot && onDeleteRemoteWorktree
      ? [{ text: 'Delete worktree', danger: true, onClick: () => onDeleteRemoteWorktree(w) }]
      : []),
  ];
  // The hover card's Files button is the one tab a runner row opens by name.
  const open = (_w?: Worktree, mode?: string) => (mode === 'files' ? onOpenRemoteWorktree?.(w, 'files') : onOpenRemoteWorktree?.(w));
  return (
    <SidebarRow
      {...rowProps}
      worktree={w as unknown as Worktree}
      chips={chips}
      mr={null}
      runnerName={w.runnerName}
      onOpen={open}
      onContextMenu={onContextMenu && menuItems.length > 0 ? (e) => onContextMenu(e, menuItems) : undefined}
      active={activeRow}
      waiting={agentWaiting(w as unknown as Worktree)}
      className="group relative flex items-stretch"
    >
      <WorktreeCard
        repo={repoName ? { id: w.localRepoId ?? repoName, name: repoName } : null}
        title={label}
        subtitle={w.name !== label ? w.name : ''}
        time={shortRelativeTime(readWorktreeLru()[w.path])}
        active={activeRow}
        muted={!reachable}
        onOpen={open}
        label={`${label} on ${w.runnerName}${reachable ? '' : ' (offline — the worktree is safe there)'}`}
        agents={<SessionAvatarStack chips={chips} testId={`card-sessions-${testIdSuffix}`} tinted />}
        agentState={agentState(w as unknown as Worktree)}
        meta={(
          <>
            {unsandboxed && (
              <span
                data-testid={`no-sandbox-${testIdSuffix}`}
                title="Sandbox build failed — agents in this worktree run directly on the runner. Rebuild sandbox from the row menu."
                className="shrink-0 rounded bg-amber-500/15 px-1 text-[11px] font-medium text-amber-300"
              >
                no sandbox
              </span>
            )}
            <span
              data-testid={`runner-icon-${testIdSuffix}`}
              role="img"
              aria-label={`${w.runnerName}${reachable ? ' runner' : ' runner, offline'}`}
              title={`${w.runnerName}${reachable ? '' : ' · offline'}`}
              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center ${
                reachable ? 'text-zinc-500' : 'text-red-400/70'
              }`}
            >
              <svg aria-hidden width="14" height="14" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                <path d="M19,2H5A3,3,0,0,0,2,5V15a3,3,0,0,0,3,3H7.64l-.58,1a2,2,0,0,0,0,2,2,2,0,0,0,1.75,1h6.46A2,2,0,0,0,17,21a2,2,0,0,0,0-2l-.59-1H19a3,3,0,0,0,3-3V5A3,3,0,0,0,19,2ZM8.77,20,10,18H14l1.2,2ZM20,15a1,1,0,0,1-1,1H5a1,1,0,0,1-1-1V14H20Zm0-3H4V5A1,1,0,0,1,5,4H19a1,1,0,0,1,1,1Z" />
              </svg>
            </span>
          </>
        )}
      />
      <HoverActions active={activeRow}>
        {/* A repo's main working tree is not removable as a worktree — the
            delete route refuses it — so its menu only offers Remove, if that. */}
        {menuItems.length > 0 && (
          <Menu
            label={`${label} on ${w.runnerName} actions`}
            items={menuItems}
          />
        )}
      </HoverActions>
    </SidebarRow>
  );
}

export function SidebarBody({
  wsId, repos, worktrees, remoteWorktrees, runnerStatuses,
  onAddRepo, onOpenWorktree, activeWorktreePath,
  onOpenMr, onOpenDiff, onNewWorktree, onNewWorktreeIn, onWorktreeSettings, onProjectSettings, onDeleteWorktree,
  onOpenRemoteWorktree, onDeleteRemoteWorktree, onRebuildSandbox,
  remoteLoading = false, onError, isActivePane = true, isCurrent = isActivePane,
}: SidebarBodyProps) {
  const mrByPath = useMrSummaries(wsId, worktrees.map((w) => w.path));
  const { focuses, loaded, active, activeId, activate, create, rename, remove, setMembership, addMembers } = useFocuses(wsId);
  const report = (what: string) => (err: unknown) => onError?.(`${what}: ${(err as Error).message}`);
  // The composer (New focus, from the list's +, the empty state, the
  // blank-space menu, ⇧⌘N and the hub gate, which seeds it with the worktree
  // being opened) and Add worktrees.
  type Seed = { seedPinId?: string | null; name?: string | null; pinIds?: string[] };
  const [composer, setComposer] = useState<Seed | null>(null);
  const [addingMembers, setAddingMembers] = useState(false);
  const openComposer = (seed: Seed = {}) => { setComposer(seed); };
  // The composer's agent: started with the task as its first prompt, then
  // its tab opened — a new worktree may take a moment to be listed.
  const worktreesRef = useRef(worktrees);
  worktreesRef.current = worktrees;
  const startAgent = (worktreePath: string, mode: AgentMode, prompt: string, behalf?: string) => {
    void createJarvisServerPort(wsId).spawn({ mode, worktreePath, ...(prompt ? { prompt } : {}), ...(behalf ? { behalf } : {}) })
      .then(async ({ tab }) => {
        for (let i = 0; i < 20; i++) {
          const w = worktreesRef.current.find((x) => x.path === worktreePath);
          if (w) { onOpenWorktree(w, mode, tab.sessionId); return; }
          await new Promise((r) => setTimeout(r, 250));
        }
      })
      .catch(report(`Could not start ${mode}`));
  };
  // Only the active pane answers the event: the carousel's neighbour panes
  // would each open one too.
  useEffect(() => {
    if (!isCurrent) return;
    const onNew = (e: Event) => openComposer((e as CustomEvent<Seed | null>).detail ?? {});
    window.addEventListener(NEW_FOCUS_EVENT, onNew);
    return () => window.removeEventListener(NEW_FOCUS_EVENT, onNew);
  }, [isCurrent]);
  // Right-click on a worktree row: its ⋯ menu, at the cursor.
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const openContextMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation(); // a row's menu, not the blank-space one below
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };
  // Last-opened times for the cards; the same map ⌘K ranks by.
  const lru = readWorktreeLru();
  // Ticket summaries the Dashboard polls for every row: a card with no name of its own borrows its ticket's.
  const tickets = useTickets();
  const browserTabs = useBrowserTabs();
  const runnerOnline = (runnerId: string) =>
    runnerStatuses.find((r) => r.runnerId === runnerId)?.online ?? false;
  const removeFromFocus = (f: Focus, pinId: string) => {
    void setMembership(f.id, pinId, false).catch(report('Could not remove from focus'));
  };
  // A card in a Focus that is not the active one: that Focus becomes active
  // first, then the card opens in it. The open waits a tick, until the
  // Dashboard has restored the newly active Focus's view, or that restore
  // would replace it.
  const inFocus = <A extends unknown[]>(f: Focus, open: (...args: A) => void) => (...args: A) => {
    if (f.id === activeId) { open(...args); return; }
    activate(f.id);
    setTimeout(() => open(...args), 0);
  };

  // "Open in <editor>": a local worktree, in the person's own editor. A UI a
  // runner box serves has no desktop editor; runner worktrees never get one.
  const { chosen: editor } = useEditors();
  const caps = useCapabilities();
  const openWorktreeInEditor = editor && !caps.runner
    ? (w: Worktree) => {
        openInEditor(wsId, { worktreePath: w.path, editor: editor.id }).catch((err: unknown) => onError?.((err as Error).message));
      }
    : undefined;

  // ⌘-click picks cards; dragging or right-clicking a picked one acts on all of them.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const togglePicked = (pinId: string) => setPicked((cur) => {
    const next = new Set(cur);
    if (!next.delete(pinId)) next.add(pinId);
    return next;
  });
  useEffect(() => {
    if (picked.size === 0) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicked(new Set()); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked]);
  // What an action on this card means: every picked one when it is among them.
  const actOn = (pinId: string) => (picked.has(pinId) ? [...picked] : [pinId]);
  const [placing, setPlacing] = useState<string[] | null>(null);
  const newFocusWith = (pinIds: string[]) => { setPicked(new Set()); setPlacing(null); openComposer({ pinIds }); };
  const addTo = (f: Focus, pinIds: string[]) => {
    setPicked(new Set());
    setPlacing(null);
    void addMembers(f.id, pinIds.filter((id) => !f.members.includes(id))).catch(report(`Could not add to ${f.name}`));
  };
  // Dropped on a Focus: it moves there from the one it was dragged out of (⌥ keeps it in both).
  const dropOn = (f: Focus, d: WorktreeDrag, copy: boolean) => {
    setPicked(new Set());
    void (async () => {
      await addMembers(f.id, d.pinIds.filter((id) => !f.members.includes(id)));
      if (d.fromFocus && !copy) for (const id of d.pinIds) await setMembership(d.fromFocus, id, false);
    })().catch(report(`Could not move to ${f.name}`));
  };
  const focusItems = (pinId: string): MenuItem[] => {
    const ids = actOn(pinId);
    return [
      ...(focuses.some((f) => ids.some((id) => !f.members.includes(id))) ? [{ text: 'Add to focus…', onClick: () => setPlacing(ids) }] : []),
      { text: ids.length > 1 ? `New focus with ${ids.length} worktrees…` : 'New focus with this…', onClick: () => newFocusWith(ids) },
    ];
  };
  const rowProps = (f: Focus | null, pinId: string) => ({
    picked: picked.has(pinId),
    onPick: () => togglePicked(pinId),
    // Several cards may come from several places: only one Focus's own card moves out of it.
    drag: () => ({ wsId, pinIds: actOn(pinId), fromFocus: actOn(pinId).length === 1 ? f?.id ?? null : null }),
    // Card onto card, both loose: a Focus with the two, like a folder on a phone.
    accepts: (d: WorktreeDrag) => !f && d.wsId === wsId && !d.fromFocus && !d.pinIds.includes(pinId),
    onDropped: (d: WorktreeDrag) => newFocusWith([pinId, ...d.pinIds]),
  });
  // Dropped on the loose part: it leaves the Focus it came from.
  const looseDrop = useDropTarget(
    (d) => d.wsId === wsId && !!d.fromFocus,
    (d) => { for (const id of d.pinIds) void setMembership(d.fromFocus!, id, false).catch(report('Could not remove from focus')); },
  );

  /** `f`: the Focus this card sits in; null when it is loose, under its repo. */
  const localRow = (f: Focus | null, w: Worktree, repoName: string) => {
    const open: OpenWorktree = f ? inFocus(f, onOpenWorktree) : onOpenWorktree;
    const activeRow = w.path === activeWorktreePath;
    const chips = sessionChips([w], browserTabs);
    const mr = mrByPath.get(w.path);
    const testIdSuffix = w.path;
    const pinId = localPinId(w);
    const menuItems: MenuItem[] = actOn(pinId).length > 1 ? focusItems(pinId) : [
      { text: 'Settings', onClick: () => onWorktreeSettings(w) },
      ...(onProjectSettings && w.repoId ? [{ text: 'Project settings', onClick: () => onProjectSettings(w.repoId!) }] : []),
      ...focusItems(pinId),
      ...(f ? [{ text: `Remove from ${f.name}`, onClick: () => removeFromFocus(f, pinId) }] : []),
      { text: 'Delete worktree', danger: true, onClick: () => onDeleteWorktree(w) },
    ];
    const ticketId = w.meta?.ticketId?.trim();
    const issue = ticketId ? tickets.issues[ticketRef(w.meta?.ticketProvider, ticketId)] : undefined;
    const { title, subtitle } = cardLines(w, repoName, { ticketSummary: issue?.summary, prTitle: mr?.title });
    const repo = repos.find((r) => r.id === w.repoId);
    return (
      <SidebarRow
        key={w.path}
        {...rowProps(f, pinId)}
        worktree={w}
        chips={chips}
        mr={mr}
        onOpen={open}
        onOpenMr={onOpenMr}
        onOpenDiff={onOpenDiff}
        onSettings={onWorktreeSettings}
        onOpenInEditor={openWorktreeInEditor}
        editorLabel={editor?.label}
        onContextMenu={(e) => openContextMenu(e, menuItems)}
        active={activeRow}
        waiting={agentWaiting(w)}
        className="group relative flex items-stretch"
      >
        <WorktreeCard
          repo={f && repo ? { id: repo.id, name: repo.name } : null}
          title={title}
          subtitle={subtitle}
          time={shortRelativeTime(lru[w.path])}
          active={activeRow}
          onOpen={() => open(w)}
          label={worktreeLabel(w)}
          agents={<SessionAvatarStack chips={chips} testId={`card-sessions-${testIdSuffix}`} tinted />}
          agentState={agentState(w)}
          meta={(
            <>
              {mr && <MergeRequestBadge worktree={w} mr={mr} onOpen={onOpenMr} testIdSuffix={testIdSuffix} showNumber />}
              {diffBadge(w, testIdSuffix)}
              {isRunning(w) && (
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center" title="running">
                  <span
                    data-testid={`run-dot-${testIdSuffix}`}
                    role="img"
                    aria-label="running"
                    className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                  />
                </span>
              )}
            </>
          )}
        />
        <HoverActions active={activeRow}>
          <Menu label={`${worktreeLabel(w)} actions`} items={menuItems} />
        </HoverActions>
      </SidebarRow>
    );
  };

  const localByPinId = new Map(worktrees.map((w) => [localPinId(w), w]));
  const remoteByPinId = new Map(remoteWorktrees.map((w) => [remotePinId(w), w]));
  // Members that resolve to nothing (deleted worktree, runner offline) render
  // nothing; they are not pruned here so a runner coming back brings its row back.
  // The toolbar's search: a Focus shows if its name matches, or any of its
  // worktrees' (then it is expanded, with only the ones that match).
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const hit = (...names: Array<string | null | undefined>) => names.some((n) => !!n && n.toLowerCase().includes(q));
  const nameOf = (pinId: string) => {
    const local = localByPinId.get(pinId);
    if (local) return worktreeLabel(local);
    const remote = remoteByPinId.get(pinId);
    return remote?.branch ?? remote?.name ?? 'worktree';
  };
  const memberHit = (pinId: string) => {
    const local = localByPinId.get(pinId);
    if (local) return hit(worktreeLabel(local), local.branch);
    const remote = remoteByPinId.get(pinId);
    return !!remote && hit(remote.branch, remote.name);
  };
  const filter: FocusFilter | null = q ? (() => {
    const ids = new Set<string>();
    const expand = new Set<string>();
    for (const f of focuses) {
      if (f.members.some(memberHit)) { ids.add(f.id); expand.add(f.id); } else if (hit(f.name)) ids.add(f.id);
    }
    return { ids, expand };
  })() : null;
  const remoteRow = (f: Focus | null, w: RemoteWorktree) => {
    const pinId = remotePinId(w);
    return (
      <RemoteRow key={pinId} w={w} repoName={f ? repos.find((r) => r.id === w.localRepoId)?.name ?? w.remoteRepoName ?? '' : undefined}
        reachable={runnerOnline(w.runnerId)} activeRow={w.path === activeWorktreePath}
        extraItems={focusItems(pinId)} extraOnly={picked.size > 1} rowProps={rowProps(f, pinId)}
        onRemove={f ? () => removeFromFocus(f, pinId) : undefined} removeLabel={f ? `Remove from ${f.name}` : undefined}
        onContextMenu={openContextMenu} onOpenRemoteWorktree={onOpenRemoteWorktree && (f ? inFocus(f, onOpenRemoteWorktree) : onOpenRemoteWorktree)} onDeleteRemoteWorktree={onDeleteRemoteWorktree} onRebuildSandbox={onRebuildSandbox} />
    );
  };
  const membersShown = (f: Focus) => (q && !hit(f.name) ? f.members.filter(memberHit) : f.members);
  const rowsOf = (f: Focus) => membersShown(f).flatMap((pinId) => {
    const local = localByPinId.get(pinId);
    if (local) return [localRow(f, local, repos.find((r) => r.id === local.repoId)?.name ?? '')];
    const remote = remoteByPinId.get(pinId);
    return remote ? [remoteRow(f, remote)] : [];
  });

  // In no Focus: under their repo, a runner's under the repo it was made from.
  const held = new Set(focuses.flatMap((f) => f.members));
  // Until the Focuses are known nothing is loose: rows must not jump into them a beat later.
  const looseGroups: LooseGroup[] = !loaded ? [] : [
    ...repos.map((r) => ({ id: r.id, name: r.name, repo: r as RepoConfig | null })),
    ...[...new Set(remoteWorktrees.filter((w) => !repos.some((r) => r.id === w.localRepoId)).map((w) => w.remoteRepoName ?? 'Other'))]
      .map((name) => ({ id: `remote:${name}`, name, repo: null })),
  ].flatMap((g) => {
    const local = g.repo ? worktrees.filter((w) => w.repoId === g.id) : [];
    const remote = remoteWorktrees.filter((w) => (g.repo ? w.localRepoId === g.id : !repos.some((r) => r.id === w.localRepoId) && (w.remoteRepoName ?? 'Other') === g.name));
    const wanted = (pinId: string) => !held.has(pinId) && (!q || hit(g.name) || memberHit(pinId));
    const l = local.filter((w) => wanted(localPinId(w)));
    const r = remote.filter((w) => wanted(remotePinId(w)));
    // A repo whose worktrees are all in Focuses says nothing here; one with none at all keeps its +.
    if (l.length + r.length === 0 && (q ? !hit(g.name) : local.length + remote.length > 0)) return [];
    return [{
      ...g,
      rows: [...l.map((w) => localRow(null, w, g.name)), ...r.map((w) => remoteRow(null, w))],
      hasActive: [...l, ...r].some((w) => w.path === activeWorktreePath),
    }];
  });

  const deleteFocus = (f: Focus) => {
    const n = f.members.length;
    if (n === 0 || confirm(`Delete "${f.name}"? Its ${n} worktree${n === 1 ? '' : 's'} stay where they are.`)) void remove(f.id).catch(report('Could not delete focus'));
  };
  // A Focus's ⋯: adding to one that isn't open switches to it first, so the
  // worktrees land where you're looking.
  const menuFor = (f: Focus): MenuItem[] => [
    { text: 'Add worktrees…', onClick: () => { if (f.id !== activeId) activate(f.id); setAddingMembers(true); } },
    { text: 'New worktree here…', onClick: () => { if (f.id !== activeId) activate(f.id); onNewWorktree(f.ticket); } },
    { text: 'Delete focus', danger: true, onClick: () => deleteFocus(f) },
  ];

  // The empty Focus's two actions: small, side by side.
  const emptyAction = 'flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[rgb(var(--pane-edge)/0.04)] px-2 py-1.5 text-[11px] text-zinc-400 hover:bg-[rgb(var(--pane-edge)/0.08)] hover:text-zinc-200';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidebarToolbar query={query} onQuery={setQuery} onAddProject={onAddRepo} onNew={() => openComposer()} shortcut={isActivePane} />
      {/* No menu on blank space: the Focus's ⋯ has New worktree and Add worktrees. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onContextMenu={(e) => e.preventDefault()}>
        <FocusList focuses={focuses} activeId={active?.id ?? null} menuFor={menuFor}
          onOpen={(id) => activate(id)}
          onRename={(id, name) => void rename(id, name).catch(report('Could not rename focus'))}
          filter={filter}
          accepts={(f, d) => d.wsId === wsId && d.fromFocus !== f.id && d.pinIds.some((id) => !f.members.includes(id) || !!d.fromFocus)}
          onDropWorktrees={dropOn}>
          {(f) => {
            const rows = rowsOf(f);
            return (
              <section aria-label={f.id === activeId ? 'Focus' : f.name}>
                {rows.length === 0 ? (
                  // Empty: one quiet line and two small actions, not two big dashed boxes.
                  <div className="flex flex-col gap-1.5 px-1 py-0.5">
                    <p className="px-1 text-[11px] text-zinc-600">No worktrees yet</p>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => { if (f.id !== activeId) activate(f.id); onNewWorktree(f.ticket); }} className={emptyAction}>
                        <PlusIcon size={12} />New worktree
                      </button>
                      <button type="button" onClick={() => { if (f.id !== activeId) activate(f.id); setAddingMembers(true); }} className={emptyAction}>
                        Add existing
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">{rows}</div>
                )}
              </section>
            );
          }}
        </FocusList>
        {/* At least a card tall, so a card can always be dragged out of a Focus. */}
        <div data-testid="loose" {...looseDrop.props} className={`min-h-16 rounded-xl ${looseDrop.over ? 'bg-sky-500/10 ring-1 ring-sky-500/70' : ''}`}>
          <LooseWorktrees groups={looseGroups} heading={focuses.length > 0} forceOpen={!!q}
            onNewWorktree={(repoId) => onNewWorktreeIn?.(repoId)}
            menuFor={(r) => (onProjectSettings ? [{ text: 'Project settings', onClick: () => onProjectSettings(r.id) }] : [])} />
          {filter && loaded && filter.ids.size === 0 && looseGroups.length === 0 && <p className="flex h-8 items-center px-2 text-[12px] text-zinc-500">No match</p>}
        </div>
        {/* First runner fetch still in flight: say so, quietly. Runner rows
            appearing a beat after the local ones otherwise looks like a bug. */}
        {remoteLoading && (
          <div className="flex items-center gap-2 rounded-md px-2 py-2 text-xs text-zinc-600">
            <span aria-hidden className="h-3 w-3 shrink-0 animate-spin rounded-full border border-zinc-800 border-t-zinc-500" />
            <span className="animate-pulse">Checking runners…</span>
          </div>
        )}
        {runnerStatuses.filter((r) => r.error).map((r) => (
          <div key={r.runnerId} className="px-2 py-1.5 text-[11px] text-amber-600/80">{r.name}: {r.error}</div>
        ))}
      </div>

      {composer && (
        <FocusComposer workspaceId={wsId} repos={repos} worktrees={worktrees} remoteWorktrees={remoteWorktrees} seedPinId={composer.seedPinId}
          seedName={composer.name} seedPinIds={composer.pinIds}
          onCreate={(name, members, ticket) => create(name, members, ticket).catch(report('Could not create focus'))}
          onStartAgent={startAgent}
          onClose={() => setComposer(null)} />
      )}
      {addingMembers && active && (
        <AddWorktreesDialog focus={active} repos={repos} worktrees={worktrees} remoteWorktrees={remoteWorktrees}
          onAdd={(ids) => void addMembers(active.id, ids).catch(report(`Could not add to ${active.name}`))}
          onClose={() => setAddingMembers(false)} />
      )}

      {placing && (
        <AddToFocusDialog what={placing.length === 1 ? nameOf(placing[0]!) : `${placing.length} worktrees`}
          focuses={focuses.filter((f) => placing.some((id) => !f.members.includes(id)))}
          onPick={(f) => addTo(f, placing)} onNew={() => newFocusWith(placing)} onClose={() => setPlacing(null)} />
      )}

      {contextMenu && (
        <MenuPopover pos={contextMenu} items={contextMenu.items} anchor="left" onClose={() => setContextMenu(null)} />
      )}
    </div>
  );
}
