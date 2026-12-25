import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoConfig, Worktree } from '../../types';
import type { Focus, RemoteWorktree } from '../../api';
import { useMrSummaries } from '../../hooks/mrSummaries';
import { publishTickets } from '../../hooks/tickets';
import { SidebarBody, type SidebarBodyProps } from './SidebarBody';
import { resetEditorsCache } from '../../hooks/editors';

vi.mock('../../hooks/mrSummaries', () => ({ useMrSummaries: vi.fn(() => new Map()) }));
const editorsApi = vi.hoisted(() => ({ list: vi.fn(), open: vi.fn() }));
vi.mock('../../api', () => ({ api: { tickets: { myIssues: vi.fn(async () => []) }, editors: editorsApi } }));

// The Focus list is a shared server-backed store; here it is a plain in-memory
// one so each test can say which Focuses exist and which is active.
const focusMock = vi.hoisted(() => ({
  focuses: [] as { id: string; name: string; members: string[]; createdAt: string; lastActiveAt: string; ticket?: { provider: 'jira' | 'linear'; key: string } }[],
  activeId: null as string | null,
  activate: vi.fn(), create: vi.fn(), rename: vi.fn(), setMembership: vi.fn(), addMembers: vi.fn(), remove: vi.fn(),
}));
vi.mock('../../hooks/useFocuses', () => ({
  useFocuses: () => ({
    focuses: focusMock.focuses, loaded: true, activeId: focusMock.activeId,
    active: focusMock.focuses.find((f) => f.id === focusMock.activeId) ?? null,
    activate: focusMock.activate, create: focusMock.create, rename: focusMock.rename,
    setMembership: focusMock.setMembership, addMembers: focusMock.addMembers, remove: focusMock.remove,
  }),
}));
const focus = (id: string, name: string, members: string[] = [], lastActiveAt = '2026-01-01', createdAt = '2026-01-01'): Focus =>
  ({ id, name, members, createdAt, lastActiveAt });
const withFocus = (...members: string[]) => { focusMock.focuses = [focus('f1', 'Billing', members)]; focusMock.activeId = 'f1'; };

const r1 = { id: 'r1', name: 'api', path: '/r1' } as RepoConfig;
const r2 = { id: 'r2', name: 'web', path: '/r2' } as RepoConfig;
const wt = (path: string, repoId: string): Worktree => ({
  path, repoId, branch: 'fx-412', meta: null, diffStats: null,
  process: { status: 'idle', pid: null, startedAt: null, port: null, detectedUrl: null, exitCode: null, external: false },
} as Worktree);

function props(over: Partial<SidebarBodyProps> = {}): SidebarBodyProps {
  return {
    wsId: 'w1', repos: [r1, r2], worktrees: [wt('/r1/wt', 'r1'), wt('/r2/wt', 'r2'), wt('/r2/other', 'r2')],
    remoteWorktrees: [], runnerStatuses: [],
    onAddRepo: vi.fn(), onOpenWorktree: vi.fn(), activePinId: null, onNewWorktree: vi.fn(),
    onWorktreeSettings: vi.fn(), onDeleteWorktree: vi.fn(),
    ...over,
  };
}
const list = () => screen.getByRole('region', { name: 'Focuses' });
/** The open Focus's cards (the worktrees in no Focus are listed below them). */
const inFocusCards = () => within(screen.getByRole('region', { name: 'Focus' }));
const openHeader = () => within(screen.getByTestId('focus-open')).getByRole('heading');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.setItem('strado:focus-expanded', JSON.stringify(['f1'])); // these tests read the cards: expanded
  sessionStorage.setItem('strado:focus-expanded-for', 'f1'); // ...as left with f1 active
  focusMock.focuses = [];
  focusMock.activeId = null;
  for (const fn of [focusMock.activate, focusMock.create, focusMock.rename, focusMock.setMembership, focusMock.addMembers, focusMock.remove]) fn.mockReset();
  focusMock.addMembers.mockResolvedValue(undefined);
  focusMock.setMembership.mockResolvedValue(undefined);
  focusMock.create.mockResolvedValue(focus('new', 'New'));
  focusMock.rename.mockResolvedValue(undefined);
  focusMock.remove.mockResolvedValue(undefined);
  vi.mocked(useMrSummaries).mockReturnValue(new Map());
  resetEditorsCache();
  editorsApi.list.mockReset().mockRejectedValue(new Error('down'));
  editorsApi.open.mockReset();
});

describe('SidebarBody: the active Focus', () => {
  it('opens the active Focus under its name and shows its worktrees as cards, in member order, skipping ids that resolve to nothing', () => {
    withFocus('local:/r2/other', 'local:/gone', 'local:/r1/wt');
    render(<SidebarBody {...props()} />);
    expect(openHeader()).toHaveTextContent(/^Billing$/); // just the Focus's name
    const section = screen.getByRole('region', { name: 'Focus' });
    const cards = within(section).getAllByRole('button', { name: 'fx-412' });
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!.closest('.group') as HTMLElement).getByText('web')).toBeInTheDocument();
    expect(within(cards[1]!.closest('.group') as HTMLElement).getByText('api')).toBeInTheDocument();
    expect(screen.queryByText('Working on')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Settled' })).toBeNull();
  });

  it('opens a worktree from its card', () => {
    const onOpenWorktree = vi.fn();
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props({ onOpenWorktree })} />);
    fireEvent.click(inFocusCards().getByRole('button', { name: 'fx-412' }));
    expect(onOpenWorktree).toHaveBeenCalledWith(expect.objectContaining({ path: '/r1/wt' }));
  });

  it('removes a card from the Focus by name, leaving the worktree alone', () => {
    withFocus('local:/r2/other');
    const onDeleteWorktree = vi.fn();
    render(<SidebarBody {...props({ onDeleteWorktree })} />);
    fireEvent.click(inFocusCards().getByRole('button', { name: 'fx-412 actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Billing' }));
    expect(focusMock.setMembership).toHaveBeenCalledWith('f1', 'local:/r2/other', false);
    expect(onDeleteWorktree).not.toHaveBeenCalled();
  });

  it('a row marks an agent only while it works or waits; the PR stays', () => {
    withFocus('local:/r1/wt', 'local:/r2/wt');
    const working = { ...wt('/r1/wt', 'r1'), claudeStatus: 'working', hasClaudeSession: true, claudeSessions: ['1'] } as Worktree;
    const waiting = { ...wt('/r2/wt', 'r2'), claudeStatus: 'waiting', hasClaudeSession: true, claudeSessions: ['1'] } as Worktree;
    vi.mocked(useMrSummaries).mockReturnValue(new Map([['/r1/wt', { state: 'open', updatedAt: '2026-01-01' }]]) as ReturnType<typeof useMrSummaries>);
    render(<SidebarBody {...props({ worktrees: [working, waiting] })} />);
    const cards = screen.getAllByRole('button', { name: 'fx-412' }).map((b) => b.closest('.group') as HTMLElement);
    expect(within(cards[0]!).getByRole('status', { name: 'agent working' })).toBeInTheDocument();
    expect(within(cards[0]!).getByTestId('pr-status-/r1/wt')).toBeInTheDocument();
    expect(within(cards[1]!).getByRole('status', { name: 'agent waiting' })).toBeInTheDocument();
    expect(cards[1]!).toHaveAttribute('data-waiting', 'true');
    expect(cards[0]!).not.toHaveAttribute('data-waiting');
  });

  it('keeps a merged worktree in the Focus, with its PR badge; nothing settles away', () => {
    withFocus('local:/r1/wt');
    vi.mocked(useMrSummaries).mockReturnValue(new Map([['/r1/wt', { state: 'merged', updatedAt: '2026-01-01' }]]) as ReturnType<typeof useMrSummaries>);
    render(<SidebarBody {...props()} />);
    expect(within(screen.getByRole('region', { name: 'Focus' })).getByRole('button', { name: 'fx-412' })).toBeInTheDocument();
  });

  it('titles a card from its ticket summary, else its PR title, when the worktree has no title of its own', () => {
    const ticketed = { ...wt('/r2/other', 'r2'), branch: 'FD-9-login', meta: { ticketId: 'FD-9', ticketProvider: 'jira' } } as Worktree;
    const pr = { ...wt('/r1/wt', 'r1'), branch: 'feat/x' } as Worktree;
    publishTickets({ issues: { 'jira:FD-9': { key: 'FD-9', summary: 'Fix login redirect', provider: 'jira', url: '' } as never } });
    vi.mocked(useMrSummaries).mockReturnValue(new Map([['/r1/wt', { state: 'open', title: 'Add rate limiting', updatedAt: '2026-01-01' }]]) as ReturnType<typeof useMrSummaries>);
    withFocus('local:/r2/other', 'local:/r1/wt');
    render(<SidebarBody {...props({ worktrees: [ticketed, pr] })} />);
    expect(screen.getByRole('button', { name: 'FD-9' })).toHaveTextContent('Fix login redirect');
    expect(screen.getByRole('button', { name: 'feat/x' })).toHaveTextContent('Add rate limiting');
  });

  it('a local card\'s menu has no Open in <editor> (Settings first)', async () => {
    editorsApi.list.mockResolvedValue({ preferred: null, editors: [{ id: 'zed', label: 'Zed', available: true, lines: true }] });
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props()} />);
    await act(async () => {});
    fireEvent.click(inFocusCards().getByRole('button', { name: 'fx-412 actions' }));
    expect(screen.queryByRole('button', { name: 'Open in Zed' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });

  it('a runner worktree\'s menu has no Open in <editor>', async () => {
    editorsApi.list.mockResolvedValue({ preferred: null, editors: [{ id: 'zed', label: 'Zed', available: true, lines: true }] });
    const remote = {
      runnerId: 'rn1', runnerName: 'gpu-box', wsBase: 'wss://rn1', remoteWsId: 'default',
      path: '/srv/wt/FX-77', name: 'FX-77', branch: 'fx-77', head: 'h', remoteRepoId: null,
      cloneUrl: null, localRepoId: 'r1', remoteRepoName: null,
    } as RemoteWorktree;
    withFocus('remote:rn1:/srv/wt/FX-77');
    render(<SidebarBody {...props({ remoteWorktrees: [remote], runnerStatuses: [{ runnerId: 'rn1', name: 'gpu-box', online: true, error: null }] as never })} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'fx-77 on gpu-box actions' }));
    expect(screen.queryByRole('button', { name: 'Open in Zed' })).toBeNull();
  });

  it('shows a runner worktree in the Focus and lets it be removed', () => {
    const remote = {
      runnerId: 'rn1', runnerName: 'gpu-box', wsBase: 'wss://rn1', remoteWsId: 'default',
      path: '/srv/wt/FX-77', name: 'FX-77', branch: 'fx-77', head: 'h', remoteRepoId: null,
      cloneUrl: null, localRepoId: 'r1', remoteRepoName: null,
    } as RemoteWorktree;
    withFocus('remote:rn1:/srv/wt/FX-77');
    render(<SidebarBody {...props({ remoteWorktrees: [remote], runnerStatuses: [{ runnerId: 'rn1', name: 'gpu-box', online: true, error: null }] as never })} />);
    fireEvent.click(screen.getByRole('button', { name: 'fx-77 on gpu-box actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Billing' }));
    expect(focusMock.setMembership).toHaveBeenCalledWith('f1', 'remote:rn1:/srv/wt/FX-77', false);
  });

  it('with no Focus, nothing is open and the list shows no New focus button (the toolbar has it)', () => {
    render(<SidebarBody {...props()} />);
    expect(screen.queryByTestId('focus-open')).toBeNull();
    // The only New focus button is the toolbar's.
    const news = screen.getAllByRole('button', { name: 'New focus' });
    expect(news).toHaveLength(1);
    expect(screen.getByTestId('sidebar-toolbar')).toContainElement(news[0]!);
  });

  it('the open Focus\'s header shows only its name and ⋯; the panel holds its worktree cards', () => {
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props()} />);
    const h = screen.getByTestId('focus-header');
    expect(within(h).queryByRole('img')).toBeNull();
    expect(h).not.toHaveAttribute('data-selected');
    const group = screen.getByTestId('focus-group');
    expect(within(group).getByRole('button', { name: 'fx-412' })).toBeInTheDocument();
  });

  it('a click anywhere on the open Focus\'s header folds and expands it; ⋯ only opens its menu', () => {
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props()} />);
    const name = () => screen.getByRole('button', { name: 'Billing' });
    expect(name()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('focus-header'));
    expect(screen.queryByTestId('focus-group')).toBeNull();
    expect(name()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId('focus-header'));
    expect(screen.getByTestId('focus-group')).toBeInTheDocument();
    // Enter or Space on the name button is its click, so the row's.
    fireEvent.click(name());
    expect(name()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(name());
    expect(name()).toHaveAttribute('aria-expanded', 'true');
    // The chevron folds too.
    fireEvent.click(screen.getByRole('button', { name: 'Fold Billing' }));
    expect(screen.queryByTestId('focus-group')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Billing' }));
    // ⋯ opens its menu only.
    fireEvent.click(screen.getByRole('button', { name: 'Billing actions' }));
    expect(screen.getByTestId('focus-group')).toBeInTheDocument();
  });

  it('an inactive row still activates and expands that Focus, alone', () => {
    focusMock.focuses = [focus('f1', 'Billing', ['local:/r1/wt']), focus('f2', 'Perf', [])];
    focusMock.activeId = 'f1';
    const { rerender } = render(<SidebarBody {...props()} />);
    focusMock.activate.mockImplementation((id: string) => { focusMock.activeId = id; });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Perf' }));
    rerender(<SidebarBody {...props()} />);
    expect(screen.getAllByTestId('focus-group')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Perf' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('a blank Focus: the header, and only the Add/New rows in its panel', () => {
    focusMock.focuses = [focus('f1', 'Billing')];
    focusMock.activeId = 'f1';
    render(<SidebarBody {...props()} />);
    expect(screen.getByTestId('focus-header')).toBeInTheDocument();
    const group = screen.getByTestId('focus-group');
    expect(within(group).getByRole('button', { name: 'Add existing' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'New worktree' })).toBeInTheDocument();
  });

  it('the empty Focus offers Add worktrees (a picker that adds the checked ones) and New worktree here (with its ticket)', () => {
    focusMock.focuses = [{ ...focus('f1', 'Billing'), ticket: { provider: 'jira', key: 'FD-9' } }];
    focusMock.activeId = 'f1';
    const onNewWorktree = vi.fn();
    render(<SidebarBody {...props({ onNewWorktree })} />);
    fireEvent.click(within(list()).getByRole('button', { name: 'New worktree' }));
    expect(onNewWorktree).toHaveBeenCalledWith({ provider: 'jira', key: 'FD-9' });
    fireEvent.click(within(list()).getByRole('button', { name: 'Add existing' }));
    const dialog = screen.getByRole('dialog', { name: 'Add worktrees to Billing' });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'api' })).getByRole('checkbox', { name: 'fx-412' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1' }));
    expect(focusMock.addMembers).toHaveBeenCalledWith('f1', ['local:/r1/wt']);
    expect(screen.queryByRole('dialog', { name: 'Add worktrees to Billing' })).toBeNull();
  });

  it('the open Focus\'s ⋯ menu: New worktree here (with its ticket) and Add worktrees; no Add repo button', () => {
    focusMock.focuses = [{ ...focus('f1', 'Billing', ['local:/r1/wt']), ticket: { provider: 'jira', key: 'FD-9' } }];
    focusMock.activeId = 'f1';
    const onNewWorktree = vi.fn();
    render(<SidebarBody {...props({ onNewWorktree })} />);
    expect(screen.queryByRole('button', { name: 'Add repo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Billing actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'New worktree here…' }));
    expect(onNewWorktree).toHaveBeenCalledWith({ provider: 'jira', key: 'FD-9' });
    fireEvent.click(screen.getByRole('button', { name: 'Billing actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add worktrees…' }));
    expect(screen.getByRole('dialog', { name: 'Add worktrees to Billing' })).toBeInTheDocument();
  });

  it('the toolbar is Search, Add project and New: Add project opens Add repo under it, New the composer', () => {
    withFocus('local:/r1/wt');
    const onAddRepo = vi.fn();
    render(<SidebarBody {...props({ onAddRepo })} />);
    const toolbar = within(screen.getByTestId('sidebar-toolbar'));
    expect(toolbar.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Search', 'Add project', 'New focus']);
    expect(toolbar.getByRole('button', { name: 'Add project' })).toHaveAttribute('title', 'Add project');
    fireEvent.click(toolbar.getByRole('button', { name: 'Add project' }));
    expect(onAddRepo).toHaveBeenCalledWith({ left: expect.any(Number), right: expect.any(Number), bottom: expect.any(Number) });
    expect(toolbar.getByRole('button', { name: 'New focus' })).toHaveAttribute('title', 'New focus (⇧⌘N)');
    fireEvent.click(toolbar.getByRole('button', { name: 'New focus' }));
    expect(screen.getByRole('dialog', { name: 'New focus' })).toBeInTheDocument();
  });

  it('search filters Focus names and the worktrees in them, expanding a Focus whose worktree matches; Esc clears', () => {
    focusMock.focuses = [focus('f1', 'Billing', ['local:/r1/wt'], '2026-01-01', '2026-01-01'), focus('f2', 'Onboarding', [], '2026-01-02', '2026-01-02'), focus('f3', 'Perf', [], '2026-01-03', '2026-01-03')];
    focusMock.activeId = 'f2';
    render(<SidebarBody {...props()} />);
    const names = () => within(list()).queryAllByRole('heading').map((h) => h.textContent).concat(within(list()).queryAllByRole('button', { name: /^Switch to / }).map((b) => b.getAttribute('aria-label')!.slice(10)));
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const input = screen.getByRole('textbox', { name: 'Search focuses and worktrees' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'per' } });
    expect(names()).toEqual(['Perf']);
    // A worktree's name: its Focus shows, expanded though it isn't active, with that card.
    fireEvent.change(input, { target: { value: 'FX-41' } });
    expect(names()).toEqual(['Billing']);
    expect(within(screen.getByTestId('focus-group')).getByRole('button', { name: 'fx-412' })).toBeInTheDocument();
    // It stays expanded while it matches; its chevron changes nothing for later either.
    fireEvent.click(screen.getByRole('button', { name: 'Fold Billing' }));
    fireEvent.change(input, { target: { value: 'nothing like it' } });
    expect(screen.getByText('No match')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Search focuses and worktrees' })).toBeNull();
    expect(names().sort()).toEqual(['Billing', 'Onboarding', 'Perf']);
    expect(screen.getAllByTestId('focus-group')).toHaveLength(1);
  });

  it('⌥⌘F opens the search, focused (⌘⇧F stays the Files tab\'s)', () => {
    render(<SidebarBody {...props()} />);
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', metaKey: true, shiftKey: true });
    expect(screen.queryByRole('textbox', { name: 'Search focuses and worktrees' })).toBeNull();
    fireEvent.keyDown(window, { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true });
    expect(screen.getByRole('textbox', { name: 'Search focuses and worktrees' })).toHaveFocus();
  });

  it('right-clicking a card opens its menu at the cursor; blank space opens nothing', () => {
    withFocus('local:/r1/wt');
    const { container } = render(<SidebarBody {...props()} />);
    fireEvent.contextMenu(inFocusCards().getByRole('button', { name: 'fx-412' }), { clientX: 40, clientY: 80 });
    const menu = screen.getByRole('menu');
    expect(menu).toHaveStyle({ left: '40px', top: '80px' });
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Settings', 'New focus with this…', 'Remove from Billing', 'Delete worktree']);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.contextMenu(container.querySelector('.overflow-y-auto')!, { clientX: 20, clientY: 300 });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a menu near the bottom of the window moves up to fit in it', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200);
    try {
      withFocus('local:/r1/wt');
      render(<SidebarBody {...props()} />);
      fireEvent.contextMenu(inFocusCards().getByRole('button', { name: 'fx-412' }), { clientX: 40, clientY: window.innerHeight - 20 });
      expect(screen.getByRole('menu')).toHaveStyle({ left: '40px', top: `${window.innerHeight - 208}px` });
    } finally { vi.restoreAllMocks(); }
  });

  it('two runners with a worktree at the same path: only the open one is marked', () => {
    const on = (runnerId: string) => ({
      runnerId, runnerName: runnerId, wsBase: '', remoteWsId: 'default', path: '/srv/wt/FX-77', name: 'FX-77', branch: 'fx-77',
      head: 'h', remoteRepoId: null, cloneUrl: null, localRepoId: 'r1', remoteRepoName: null,
    } as RemoteWorktree);
    render(<SidebarBody {...props({ worktrees: [], remoteWorktrees: [on('rn1'), on('rn2')], activePinId: 'remote:rn2:/srv/wt/FX-77' })} />);
    const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^fx-77 on ${name}(?! actions)`) }).closest('.group');
    expect(card('rn2')).toHaveAttribute('data-active', 'true');
    expect(card('rn1')).not.toHaveAttribute('data-active');
  });

  it('the new-focus event (⇧⌘N, the hub gate) opens the composer, seeded with the worktree being opened', async () => {
    render(<SidebarBody {...props()} />);
    fireEvent(window, new CustomEvent('strado:new-focus', { detail: { seedPinId: 'local:/r2/other' } }));
    const dialog = screen.getByRole('dialog', { name: 'New focus' });
    expect(within(dialog).getByLabelText('What are you working on?')).toHaveValue('fx-412');
    expect(within(dialog).getByRole('button', { name: 'Remove fx-412' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create focus' }));
    await waitFor(() => expect(focusMock.create).toHaveBeenCalledWith('fx-412', ['local:/r2/other'], undefined));
  });
});

describe('SidebarBody: the Focus accordion', () => {
  beforeEach(() => {
    focusMock.focuses = [
      // Created Billing, Onboarding, Perf; last used Onboarding, Billing, Perf.
      focus('f1', 'Billing', ['local:/r1/wt'], '2026-02-01', '2025-12-01'),
      focus('f2', 'Onboarding', [], '2026-03-01', '2025-12-02'),
      focus('f3', 'Perf', ['local:/r2/wt', 'local:/r2/other'], '2026-01-01', '2025-12-03'),
    ];
    focusMock.activeId = 'f1';
  });
  const rowNames = () => within(list()).getAllByRole('button', { name: /^Switch to / }).map((b) => b.getAttribute('aria-label')!.replace('Switch to ', ''));

  it('only the active Focus is open; every other one is a row, in creation order', () => {
    render(<SidebarBody {...props()} />);
    expect(screen.getAllByTestId('focus-open')).toHaveLength(1);
    expect(openHeader()).toHaveTextContent('Billing');
    expect(within(screen.getByTestId('focus-open')).getByRole('button', { name: 'fx-412' })).toBeInTheDocument();
    expect(rowNames()).toEqual(['Onboarding', 'Perf']);
  });

  it('clicking a row activates that Focus', () => {
    render(<SidebarBody {...props()} />);
    fireEvent.click(within(list()).getByRole('button', { name: 'Switch to Perf' }));
    expect(focusMock.activate).toHaveBeenCalledWith('f3');
  });

  // Each Focus's own panel (its worktree cards), or null while it is folded.
  const panelOf = (name: string) => {
    const header = screen.queryByRole('button', { name: `Switch to ${name}` }) ?? screen.getByRole('heading', { name });
    return within(header.closest('[data-focus-item]') as HTMLElement).queryByTestId('focus-group');
  };

  it('switching is the accordion: the new active Focus alone is expanded', () => {
    const { rerender } = render(<SidebarBody {...props()} />);
    focusMock.activeId = 'f3';
    rerender(<SidebarBody {...props()} />);
    expect(openHeader()).toHaveTextContent('Perf');
    expect(rowNames()).toEqual(['Billing', 'Onboarding']);
    expect(panelOf('Perf')).not.toBeNull();
    expect(panelOf('Billing')).toBeNull();
    expect(screen.getAllByTestId('focus-group')).toHaveLength(1);
  });

  it('clicking B activates it, expands it and collapses A; the order stays', () => {
    const { rerender } = render(<SidebarBody {...props()} />);
    expect(panelOf('Billing')).not.toBeNull();
    focusMock.activate.mockImplementation((id: string) => { focusMock.activeId = id; });
    fireEvent.click(within(list()).getByRole('button', { name: 'Switch to Perf' }));
    expect(focusMock.activate).toHaveBeenCalledWith('f3');
    rerender(<SidebarBody {...props()} />);
    expect(panelOf('Perf')).not.toBeNull();
    expect(panelOf('Billing')).toBeNull();
    fireEvent.click(within(list()).getByRole('button', { name: 'Switch to Billing' }));
    rerender(<SidebarBody {...props()} />);
    expect(panelOf('Billing')).not.toBeNull();
    expect(panelOf('Perf')).toBeNull();
    expect(rowNames()).toEqual(['Onboarding', 'Perf']);
    expect(openHeader()).toHaveTextContent('Billing');
  });

  it('the chevron expands a Focus and does not activate it; several can be expanded at once', () => {
    render(<SidebarBody {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show Perf' }));
    expect(focusMock.activate).not.toHaveBeenCalled();
    expect(within(panelOf('Perf')!).getAllByRole('button', { name: 'fx-412' })).toHaveLength(2);
    expect(panelOf('Billing')).not.toBeNull();
    expect(screen.getAllByTestId('focus-group')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Fold Perf' }));
    expect(panelOf('Perf')).toBeNull();
    expect(focusMock.activate).not.toHaveBeenCalled();
  });

  it('what is expanded survives a reload, per window', () => {
    const { unmount } = render(<SidebarBody {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show Onboarding' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fold Billing' }));
    unmount();
    render(<SidebarBody {...props()} />);
    expect(panelOf('Onboarding')).not.toBeNull();
    expect(panelOf('Billing')).toBeNull();
    expect(panelOf('Perf')).toBeNull();
  });

  it('a new window opens with the active Focus expanded, alone', () => {
    sessionStorage.removeItem('strado:focus-expanded');
    sessionStorage.removeItem('strado:focus-expanded-for');
    render(<SidebarBody {...props()} />);
    expect(screen.getAllByTestId('focus-group')).toHaveLength(1);
    expect(panelOf('Billing')).not.toBeNull();
  });

  it('a switch made while the sidebar was not mounted is applied when it comes back', () => {
    sessionStorage.setItem('strado:focus-expanded', JSON.stringify(['f1']));
    focusMock.activeId = 'f3'; // the state was left for f1
    render(<SidebarBody {...props()} />);
    expect(panelOf('Perf')).not.toBeNull();
    expect(panelOf('Billing')).toBeNull();
  });

  it('the active Focus folded is still clearly the current one: its header', () => {
    sessionStorage.setItem('strado:focus-expanded', '[]');
    render(<SidebarBody {...props()} />);
    expect(screen.getByTestId('focus-header')).toHaveTextContent('Billing');
    expect(panelOf('Billing')).toBeNull();
  });

  it('a card in an expanded Focus that is not the active one activates that Focus, then opens', async () => {
    const calls: string[] = [];
    focusMock.activate.mockImplementation((id: string) => calls.push(`activate ${id}`));
    const onOpenWorktree = vi.fn((w: Worktree) => calls.push(`open ${w.path}`));
    render(<SidebarBody {...props({ onOpenWorktree })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show Perf' }));
    fireEvent.click(within(panelOf('Perf')!).getAllByRole('button', { name: 'fx-412' })[0]!);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(calls).toEqual(['activate f3', 'open /r2/wt']);
    // In the active Focus, a card just opens.
    fireEvent.click(within(panelOf('Billing')!).getByRole('button', { name: 'fx-412' }));
    expect(calls).toEqual(['activate f3', 'open /r2/wt', 'open /r1/wt']);
  });

  it('a Focus row shows just its name: no badges, and agent faces stay on the worktree cards', () => {
    const working = { ...wt('/r2/wt', 'r2'), claudeStatus: 'working', hasClaudeSession: true, claudeSessions: ['1'] } as Worktree;
    render(<SidebarBody {...props({ worktrees: [wt('/r1/wt', 'r1'), working, wt('/r2/other', 'r2')] })} />);
    for (const name of ['Perf', 'Onboarding']) {
      const row = within(list()).getByRole('button', { name: `Switch to ${name}` });
      expect(within(row).queryByRole('img')).toBeNull();
      expect(row).toHaveTextContent(new RegExp(`^${name}$`));
    }
  });

  it('clicking a Focus does not move it: activating touches its last-active time, never its place', () => {
    const order = () => within(list()).getAllByRole('heading').concat(within(list()).getAllByRole('button', { name: /^Switch to / }))
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map((el) => el.getAttribute('aria-label')?.replace('Switch to ', '') ?? el.textContent);
    const { rerender } = render(<SidebarBody {...props()} />);
    expect(order()).toEqual(['Billing', 'Onboarding', 'Perf']);
    fireEvent.click(within(list()).getByRole('button', { name: 'Switch to Perf' }));
    // As useFocuses does: Perf becomes active and the server stamps it as just used.
    focusMock.focuses = focusMock.focuses.map((f) => (f.id === 'f3' ? { ...f, lastActiveAt: '2026-09-01' } : f));
    focusMock.activeId = 'f3';
    rerender(<SidebarBody {...props()} />);
    expect(order()).toEqual(['Billing', 'Onboarding', 'Perf']);
  });

  it('a new Focus is appended at the bottom', () => {
    const { rerender } = render(<SidebarBody {...props()} />);
    focusMock.focuses = [...focusMock.focuses, focus('f0', 'Alpha', [], '2026-09-01', '2026-09-01')];
    rerender(<SidebarBody {...props()} />);
    expect(rowNames()).toEqual(['Onboarding', 'Perf', 'Alpha']);
  });

  it('every Focus shows, in creation order: no cap, no Show all', () => {
    // Created g0…g8 in order; last used the other way round.
    focusMock.focuses = Array.from({ length: 9 }, (_, i) => focus(`g${i}`, `F${i}`, [], `2026-0${9 - i}-01`, `2025-0${i + 1}-01`));
    focusMock.activeId = 'g8';
    render(<SidebarBody {...props()} />);
    expect(rowNames()).toEqual(['F0', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7']);
    expect(openHeader()).toHaveTextContent('F8');
    expect(screen.queryByRole('button', { name: /Show all|Show fewer/ })).toBeNull();
  });

  it('the list has no header of its own (New focus is the workspace row\'s +)', () => {
    render(<SidebarBody {...props()} />);
    expect(within(list()).queryByRole('button', { name: 'New focus' })).toBeNull();
    expect(within(list()).queryByText(/^Focuses$/i)).toBeNull();
  });

  it('the open Focus renames inline and deletes from its ⋯ menu, confirming when it has members', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SidebarBody {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Billing actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Rename Billing');
    fireEvent.change(field, { target: { value: 'Payments' } });
    fireEvent.submit(field.closest('form')!);
    expect(focusMock.rename).toHaveBeenCalledWith('f1', 'Payments');
    fireEvent.click(screen.getByRole('button', { name: 'Billing actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete focus' }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete "Billing"? Its 1 worktree stays where it is.');
    expect(focusMock.remove).toHaveBeenCalledWith('f1');
    confirmSpy.mockRestore();
  });

  it('a Focus that could not be created keeps the composer open, with the text and why', async () => {
    focusMock.create.mockRejectedValue(new Error('server down'));
    render(<SidebarBody {...props()} />);
    act(() => { window.dispatchEvent(new CustomEvent('strado:new-focus', { detail: { name: 'Payments' } })); });
    fireEvent.click(screen.getByRole('button', { name: 'Create focus' }));
    expect(await screen.findByText('server down')).toBeInTheDocument();
    expect(screen.getByLabelText('What are you working on?')).toHaveValue('Payments');
  });

  it('the ⇧⌘N event opens the composer', () => {
    render(<SidebarBody {...props()} />);
    act(() => { window.dispatchEvent(new Event('strado:new-focus')); });
    expect(screen.getByRole('dialog', { name: 'New focus' })).toBeInTheDocument();
  });
});

describe('SidebarBody: worktrees in no Focus', () => {
  const loose = () => screen.getByRole('region', { name: 'Worktrees' });
  const three = [wt('/r1/wt', 'r1'), { ...wt('/r2/wt', 'r2'), branch: 'feat/a' }, { ...wt('/r2/other', 'r2'), branch: 'feat/b' }] as Worktree[];
  const row = (name: string) => screen.getByRole('button', { name }).closest('.group') as HTMLElement;
  const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' });
  const drag = (from: HTMLElement, to: HTMLElement, over: Record<string, unknown> = {}) => {
    const dt = dataTransfer();
    fireEvent.dragStart(from, { dataTransfer: dt });
    const taken = !fireEvent.dragOver(to, { dataTransfer: dt, ...over });
    // jsdom has no DragEvent, so the modifier keys are put on by hand.
    const drop = createEvent.drop(to, { dataTransfer: dt });
    for (const [k, v] of Object.entries(over)) Object.defineProperty(drop, k, { value: v });
    fireEvent(to, drop);
    fireEvent.dragEnd(from, { dataTransfer: dt });
    return taken;
  };

  it('no Focus at all: just the repos and their worktrees, open, with nothing about Focuses; a click opens one', () => {
    const onOpenWorktree = vi.fn();
    render(<SidebarBody {...props({ worktrees: three, onOpenWorktree })} />);
    expect(within(loose()).getAllByTestId('loose-repo')).toHaveLength(2);
    expect(screen.queryByText('Repos')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'feat/a' }));
    expect(onOpenWorktree).toHaveBeenCalledWith(expect.objectContaining({ path: '/r2/wt' }));
    expect(focusMock.activate).not.toHaveBeenCalled();
  });

  it('one kind of row everywhere, a branch of the tree under its heading; the repo is named only in a Focus', () => {
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props({ worktrees: three })} />);
    for (const name of ['feat/a', 'fx-412']) expect(row(name).parentElement).toHaveClass('tree-rows');
    expect(row('feat/a')).toHaveTextContent(/^feat\/a$/);
    expect(row('fx-412')).toHaveTextContent(/^fx-412api$/);
  });

  it('with Focuses, only what none of them holds is listed below, under its repo; a repo with nothing left is not', () => {
    withFocus('local:/r1/wt', 'local:/r2/wt');
    render(<SidebarBody {...props({ worktrees: three })} />);
    expect(screen.getByText('Repos')).toBeInTheDocument();
    expect(within(loose()).getAllByTestId('loose-repo')).toHaveLength(1);
    expect(within(loose()).getByRole('button', { name: 'feat/b' })).toBeInTheDocument();
    expect(within(loose()).queryByRole('button', { name: 'feat/a' })).toBeNull();
  });

  it('a repo folds and stays folded; many rows start folded, but the open worktree\'s repo', () => {
    const { unmount } = render(<SidebarBody {...props({ worktrees: three })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fold web' }));
    unmount();
    const again = render(<SidebarBody {...props({ worktrees: three })} />);
    expect(screen.queryByRole('button', { name: 'feat/a' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show web' })).toHaveTextContent(/^web$/);
    again.unmount();
    localStorage.clear();
    const many = [...Array.from({ length: 13 }, (_, i) => ({ ...wt(`/r2/m${i}`, 'r2'), branch: `m${i}` }) as Worktree), wt('/r1/wt', 'r1')];
    render(<SidebarBody {...props({ worktrees: many, activePinId: 'local:/r1/wt' })} />);
    expect(screen.getByRole('button', { name: 'Show web' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'fx-412' })).toBeInTheDocument();
  });

  it('a repo\'s + starts a worktree there; search covers loose worktrees and repos', () => {
    const onNewWorktreeIn = vi.fn();
    render(<SidebarBody {...props({ worktrees: three, onNewWorktreeIn })} />);
    fireEvent.click(screen.getByRole('button', { name: 'New worktree in web' }));
    expect(onNewWorktreeIn).toHaveBeenCalledWith('r2');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search focuses and worktrees' }), { target: { value: 'feat/b' } });
    expect(within(loose()).getAllByTestId('loose-repo')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'feat/a' })).toBeNull();
    // Matches always show, so a click on their heading must not fold the repo for later.
    fireEvent.click(screen.getByRole('button', { name: 'Fold web' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search focuses and worktrees' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'feat/a' })).toBeInTheDocument();
  });

  it('dragged onto a Focus it joins it; from one Focus to another it moves, with ⌥ it stays in both', async () => {
    focusMock.focuses = [focus('f1', 'Billing', ['local:/r1/wt'], '1', '1'), focus('f2', 'Perf', [], '2', '2')];
    focusMock.activeId = 'f1';
    render(<SidebarBody {...props({ worktrees: three })} />);
    const perf = screen.getByTestId('focus-row');
    expect(drag(row('feat/a'), perf)).toBe(true);
    await waitFor(() => expect(focusMock.addMembers).toHaveBeenCalledWith('f2', ['local:/r2/wt']));
    expect(focusMock.setMembership).not.toHaveBeenCalled();
    drag(row('fx-412'), perf);
    await waitFor(() => expect(focusMock.setMembership).toHaveBeenCalledWith('f1', 'local:/r1/wt', false));
    focusMock.setMembership.mockClear();
    drag(row('fx-412'), perf, { altKey: true });
    await act(async () => {});
    expect(focusMock.addMembers).toHaveBeenCalledTimes(3);
    expect(focusMock.setMembership).not.toHaveBeenCalled();
    // Back onto its own Focus means nothing.
    expect(drag(row('fx-412'), screen.getByTestId('focus-open'))).toBe(false);
  });

  it('dragged out of a Focus onto the loose part, it leaves it', async () => {
    withFocus('local:/r1/wt');
    render(<SidebarBody {...props({ worktrees: three })} />);
    drag(row('fx-412'), screen.getByTestId('loose'));
    await waitFor(() => expect(focusMock.setMembership).toHaveBeenCalledWith('f1', 'local:/r1/wt', false));
  });

  it('one loose card dropped on another starts a Focus with both; nothing is made until Create', async () => {
    render(<SidebarBody {...props({ worktrees: three })} />);
    drag(row('feat/a'), row('fx-412'));
    const dialog = screen.getByRole('dialog', { name: 'New focus' });
    expect(focusMock.create).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('What are you working on?'), { target: { value: 'Login' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create focus' }));
    await waitFor(() => expect(focusMock.create).toHaveBeenCalledWith('Login', ['local:/r1/wt', 'local:/r2/wt'], undefined));
  });

  it('⌘-click picks several without opening; right-click then acts on all of them, and only offers that', async () => {
    focusMock.focuses = [focus('f1', 'Billing'), focus('f2', 'Perf')];
    const onOpenWorktree = vi.fn();
    render(<SidebarBody {...props({ worktrees: three, onOpenWorktree })} />);
    fireEvent.click(screen.getByRole('button', { name: 'feat/a' }), { metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'feat/b' }), { metaKey: true });
    expect(onOpenWorktree).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'feat/b' }));
    expect(within(screen.getByRole('menu')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add to focus…', 'New focus with 2 worktrees…']);
    fireEvent.click(screen.getByRole('button', { name: 'Add to focus…' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Add 2 worktrees to a focus' })).getByRole('button', { name: 'Perf' }));
    await waitFor(() => expect(focusMock.addMembers).toHaveBeenCalledWith('f2', ['local:/r2/wt', 'local:/r2/other']));
    expect(document.querySelector('[data-picked]')).toBeNull();
  });
});
