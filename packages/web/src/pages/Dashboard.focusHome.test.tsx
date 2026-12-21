import { render, screen, act, fireEvent, within } from '@testing-library/react';
import { Profiler } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws-a', name: 'A', color: 'zinc', icon: 'A', defaultPortBase: 3000, logDir: null }, allWorkspaces: [], switchTo: vi.fn() }),
}));
const intercom = vi.hoisted(() => ({
  peer: { agentId: 'claude-1@a', alias: null, mode: 'claude', worktreePath: '/a/A-1', sessionId: '1', executionId: 'E', lifecycle: 'idle', live: true } as Record<string, unknown>,
  refresh: vi.fn(async () => {}),
}));
vi.mock('../contexts/IntercomContext', () => ({
  useIntercom: () => ({ peers: [intercom.peer], loaded: true, error: null, refresh: intercom.refresh }),
}));

const focusList = vi.hoisted(() => ({ members: [] as string[] }));
const wtList = vi.hoisted(() => ({ extra: [] as unknown[] }));
vi.mock('../api', () => ({
  api: {
    focuses: {
      list: async () => [{ id: 'f-a', name: 'Billing', members: focusList.members, createdAt: 't', lastActiveAt: 't' }],
      create: vi.fn(), update: vi.fn(async () => ({})), remove: vi.fn(),
    },
    repos: { list: vi.fn().mockResolvedValue([{ id: 'ra', name: 'Repo A' }]) },
    worktrees: { list: vi.fn(async () => [{ path: '/a/A-1', repoId: 'ra', branch: 'a-1', meta: { ticketId: 'A-1' }, process: { status: 'idle' }, tracked: true }, ...wtList.extra]) },
    jira: { status: vi.fn().mockResolvedValue({ configured: false, baseUrl: null }) },
    tickets: { providers: vi.fn().mockResolvedValue([]), issues: vi.fn().mockResolvedValue({ issues: {}, missing: [], errors: {} }) },
    reviews: { list: vi.fn().mockResolvedValue({ reviews: [], repositories: [], counts: { open: 0, merged: 0, closed: 0 }, page: 1, pageSize: 20, hasMore: false, pageLimit: null }) },
    org: { get: vi.fn().mockRejectedValue(new Error('no account')) },
    runners: { remoteWorktrees: vi.fn().mockImplementation(() => new Promise(() => {})) },
  },
}));
const hubProps = vi.hoisted(() => ({ last: null as null | { path: string; mode?: string; sessionId?: string } }));
vi.mock('./TerminalView', () => ({
  TerminalView: (p: { worktree: { path: string }; mode?: string; sessionId?: string }) => {
    hubProps.last = { path: p.worktree.path, mode: p.mode, sessionId: p.sessionId };
    return <div data-testid="inline-hub" />;
  },
}));

import { Dashboard } from './Dashboard';

(globalThis as unknown as { EventSource: unknown }).EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
import { __resetFocuses } from '../hooks/useFocuses';
import { showSidebarOnHome } from './dashboardTestHome';

const noop = vi.fn();
/** The Focus was left on this worktree (stored per Focus, across launches). */
const leftOn = (path: string) => localStorage.setItem('strado:selected-by-focus', JSON.stringify({ 'f-a': path }));
function renderDashboard() {
  render(
    <Dashboard onNewWorktree={noop} onShowLogs={noop} onMenu={noop} onOpenNote={noop} onOpenDiff={noop} onCloseOverlays={noop} onDeleteWorktree={noop}
      update={{ phase: 'idle', info: null, progress: 0, error: null, mode: 'swap' as const, onUpdate: noop, onInstall: noop, onDismiss: noop }} />,
  );
  showSidebarOnHome();
}

describe('Dashboard: a Focus with nothing open', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('strado:focus-expanded', JSON.stringify(['f-a'])); // these tests read the cards: expanded
    localStorage.setItem('strado:sidebar-collapsed:v2', '0');
    localStorage.setItem('strado:active-focus-by-ws', JSON.stringify({ 'ws-a': 'f-a' }));
    __resetFocuses();
    hubProps.last = null;
  });

  it('app open with a Focus active and no saved view: home, and no hub', async () => {
    focusList.members = ['local:/a/A-1'];
    renderDashboard();
    await act(async () => {});
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeInTheDocument();
    expect(hubProps.last).toBeNull();
  });

  it('a click on the open Focus\'s header only folds and unfolds it', async () => {
    focusList.members = ['local:/a/A-1'];
    renderDashboard();
    await act(async () => {});
    const header = screen.getByTestId('focus-header');
    expect(screen.getByTestId('focus-open')).toHaveAttribute('data-expanded', 'true');
    fireEvent.click(header);
    expect(screen.getByTestId('focus-open')).not.toHaveAttribute('data-expanded');
    fireEvent.click(header);
    expect(screen.getByTestId('focus-open')).toHaveAttribute('data-expanded', 'true');
    expect(hubProps.last).toBeNull();
  });

  it('a fresh load with storage from older builds settles: no update loop', async () => {
    focusList.members = [];
    // Expanded sets naming Focuses that are gone, made for another Focus; an old chat flag.
    sessionStorage.setItem('strado:focus-expanded', JSON.stringify(['gone', 'f-a', 'other']));
    sessionStorage.setItem('strado:focus-expanded-for', 'gone');
    sessionStorage.setItem('strado:jarvis-by-focus', JSON.stringify(['f-a', 'gone']));
    localStorage.setItem('strado:selected-by-focus', JSON.stringify({ 'f-a': '/gone', gone: '/a/A-1' }));
    let commits = 0;
    render(
      <Profiler id="dash" onRender={() => { commits += 1; }}>
        <Dashboard onNewWorktree={noop} onShowLogs={noop} onMenu={noop} onOpenNote={noop} onOpenDiff={noop} onCloseOverlays={noop} onDeleteWorktree={noop}
          update={{ phase: 'idle', info: null, progress: 0, error: null, mode: 'swap' as const, onUpdate: noop, onInstall: noop, onDismiss: noop }} />
      </Profiler>,
    );
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeInTheDocument();
    const settled = commits;
    expect(settled).toBeLessThan(40);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(commits).toBe(settled);
    expect(JSON.parse(sessionStorage.getItem('strado:focus-expanded')!)).toEqual(['f-a']);
  });

  it('app open restores the worktree the Focus had open', async () => {
    focusList.members = ['local:/a/A-1'];
    leftOn('/a/A-1');
    renderDashboard();
    await act(async () => {});
    expect(hubProps.last).toEqual(expect.objectContaining({ path: '/a/A-1' }));
    expect(screen.queryByRole('heading', { name: 'What do you want to do?' })).toBeNull();
  });

  it('no Focus active: the global home', async () => {
    focusList.members = ['local:/a/A-1'];
    localStorage.removeItem('strado:active-focus-by-ws');
    renderDashboard();
    await act(async () => {});
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeInTheDocument();
  });

  it('home lists the active Focus\'s recent worktrees; one opens on click', async () => {
    focusList.members = ['local:/a/A-1'];
    localStorage.setItem('strado:worktree-lru', JSON.stringify({ '/a/A-1': Date.now() - 120_000 }));
    renderDashboard();
    await act(async () => {});
    const recent = screen.getByRole('list', { name: 'Recent' });
    fireEvent.click(within(recent).getByRole('button', { name: /A-1/ }));
    expect(hubProps.last).toEqual(expect.objectContaining({ path: '/a/A-1' }));
  });
});
