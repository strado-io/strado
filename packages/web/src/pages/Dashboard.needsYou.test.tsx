import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncExternalStore } from 'react';

// An agent in another workspace needs you: the switcher says so, and a click
// lands on its tab, in the Focus that already holds its worktree.
const h = vi.hoisted(() => ({
  ws: 'a', meta: null as { ticketId: string } | null, subs: new Set<() => void>(), update: vi.fn(), attention: vi.fn(), stations: vi.fn(), remote: vi.fn(),
  spaces: ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), color: '#334455', icon: id, defaultPortBase: 3000, logDir: null })),
  focuses: {
    a: [{ id: 'fa', name: 'A work', members: ['local:/a/one'], createdAt: 't', lastActiveAt: 't' }],
    b: [{ id: 'fb1', name: 'Other', members: ['local:/b/other'], createdAt: 't', lastActiveAt: 't' },
      { id: 'fb2', name: 'Dashcam', members: ['local:/b/fix'], createdAt: 't', lastActiveAt: 't' }],
  } as Record<string, { id: string; name: string; members: string[]; createdAt: string; lastActiveAt: string }[]>,
}));
vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => {
    const ws = useSyncExternalStore((cb) => { h.subs.add(cb); return () => { h.subs.delete(cb); }; }, () => h.ws);
    return { workspace: h.spaces.find((s) => s.id === ws)!, allWorkspaces: h.spaces, refresh: vi.fn(), switchTo: async (id: string) => { h.ws = id; for (const s of [...h.subs]) s(); } };
  },
}));
vi.mock('../contexts/IntercomContext', () => ({ useIntercom: () => ({ peers: [], loaded: true, error: null, refresh: vi.fn() }) }));
vi.mock('../api', () => {
  const wt = (path: string) => ({ path, repoId: 'r1', branch: path, meta: h.meta, process: { status: 'idle' }, tracked: true });
  const trees: Record<string, string[]> = { a: ['/a/one'], b: ['/b/other', '/b/fix'] };
  return { api: {
    attention: h.attention,
    focuses: { list: vi.fn(async (ws: string) => h.focuses[ws]), update: h.update },
    repos: { list: vi.fn(async () => [{ id: 'r1', name: 'Repo One' }]) },
    worktrees: { list: vi.fn(async (ws: string) => trees[ws]!.map(wt)) },
    jira: { status: vi.fn().mockResolvedValue({ configured: false, baseUrl: null }) },
    intercom: { stations: h.stations },
    tickets: { providers: vi.fn().mockResolvedValue([]), issues: vi.fn().mockResolvedValue({ issues: {}, missing: [], errors: {} }) },
    runners: { remoteWorktrees: h.remote },
    org: { get: vi.fn().mockRejectedValue(new Error('no account')) },
    license: { get: vi.fn().mockResolvedValue({ license: null }) },
    profile: { get: vi.fn().mockResolvedValue({ fullName: 'T', callMe: 'T', telemetryOptOut: false }) },
    modelCredential: { get: vi.fn().mockResolvedValue({ present: false, last4: null }) },
  } };
});
vi.mock('./TerminalView', () => ({
  TerminalView: (p: { worktree: { path: string }; mode?: string; sessionId?: string }) =>
    <div data-testid="inline-hub">{`${p.worktree.path} ${p.mode ?? '-'} ${p.sessionId ?? '-'}`}</div>,
}));
(globalThis as unknown as { EventSource: unknown }).EventSource = class { addEventListener() {} removeEventListener() {} close() {} };

import { Dashboard } from './Dashboard';
import { __resetFocuses } from '../hooks/useFocuses';

const noop = vi.fn();
const need = { id: 'p1', kind: 'permission', title: 'run a command', agentId: 'claude-2@fix', name: 'claude-2', mode: 'claude', sessionId: '2', worktreePath: '/b/fix', worktreeName: 'fix' };
const renderIt = () => {
  render(<Dashboard onNewWorktree={noop} onMenu={noop} onOpenDiff={noop} onCloseOverlays={noop} onDeleteWorktree={noop}
    update={{ phase: 'idle', info: null, progress: 0, error: null, mode: 'swap' as const, onUpdate: noop, onInstall: noop, onDismiss: noop }} />);
};

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); __resetFocuses();
  h.ws = 'a'; h.update.mockReset().mockImplementation(async (ws: string, id: string) => h.focuses[ws]!.find((f) => f.id === id));
  h.stations.mockReset().mockResolvedValue({ stations: [], orphanCalls: [] });
  h.remote.mockReset().mockResolvedValue({ runners: [], worktrees: [] });
  localStorage.setItem('strado:sidebar-collapsed:v2', '0');
  // Workspace b was left on another Focus, with another worktree open.
  localStorage.setItem('strado:active-focus-by-ws', JSON.stringify({ a: 'fa', b: 'fb1' }));
  localStorage.setItem('strado:selected-by-focus', JSON.stringify({ fb1: '/b/other', fb2: '/b/other' }));
  h.attention.mockResolvedValue({ workspaces: [{ id: 'a', name: 'A', needs: [], finished: [] }, { id: 'b', name: 'B', needs: [need], finished: [] }] });
});

describe('Dashboard: an agent in another workspace needs you', () => {
  it('a click in the switcher opens its exact tab, in its own Focus, adding it to no other', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch workspace, current: A, 1 agent needs you' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Needs you' })).getByRole('menuitem'));
    await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/fix claude 2'));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/fix claude 2');
    expect(h.ws).toBe('b');
    expect(JSON.parse(localStorage.getItem('strado:active-focus-by-ws')!)).toEqual({ a: 'fa', b: 'fb2' });
    expect(h.update.mock.calls.filter(([, , patch]) => (patch as { addMembers?: unknown }).addMembers)).toEqual([]);
  });

  it('in the open workspace too: it moves to the Focus that holds the worktree', async () => {
    h.ws = 'b';
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch workspace, current: B, 1 agent needs you' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Needs you' })).getByRole('menuitem'));
    await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/fix claude 2'));
    expect(JSON.parse(localStorage.getItem('strado:active-focus-by-ws')!).b).toBe('fb2');
    expect(h.update.mock.calls.filter(([, , patch]) => (patch as { addMembers?: unknown }).addMembers)).toEqual([]);
  });

  it('notifies about it, and a click on the notification goes there', async () => {
    const made: { title: string; onclick?: () => void }[] = [];
    class N { static permission = 'granted'; onclick?: () => void; constructor(public title: string) { made.push(this); } }
    vi.stubGlobal('Notification', N);
    try {
      const quiet = { workspaces: [{ id: 'b', name: 'B', needs: [], finished: [] }] };
      h.attention.mockReset().mockResolvedValueOnce(quiet).mockResolvedValue({ workspaces: [{ id: 'b', name: 'B', needs: [need], finished: [] }] });
      renderIt();
      await waitFor(() => expect(made.map((n) => n.title)).toEqual(['B · fix: claude-2 needs you']), { timeout: 8000 });
      act(() => made[0]!.onclick!());
      await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/fix claude 2'));
    } finally { vi.unstubAllGlobals(); }
  }, 12_000);
});

describe('Dashboard: a call in a main checkout (its stored ticket is empty)', () => {
  it('names the worktree in the notification', async () => {
    const made: string[] = [];
    class N { static permission = 'granted'; constructor(title: string) { made.push(title); } }
    vi.stubGlobal('Notification', N);
    const sources: { url: string; on: Record<string, (e: { data: string }) => void> }[] = [];
    vi.stubGlobal('EventSource', class {
      on: Record<string, (e: { data: string }) => void> = {};
      constructor(public url: string) { sources.push(this); }
      addEventListener(type: string, cb: (e: { data: string }) => void) { this.on[type] = cb; }
      removeEventListener() {}
      close() {}
    });
    h.meta = { ticketId: '' };
    try {
      const station = (calls: unknown[]) => ({ orphanCalls: [], stations: [{ agentId: 'claude-1@one', alias: null, name: 'claude-1', mode: 'claude', worktreePath: '/a/one', worktreeName: 'one', sessionId: '1', lifecycle: 'idle', live: true, needsYou: !!calls.length, calls, lastActivityAt: 1 }] });
      h.stations.mockResolvedValue(station([]));
      renderIt();
      await screen.findByRole('button', { name: /^Switch workspace/ });
      await act(async () => {});
      h.stations.mockResolvedValue(station([{ id: 'e1', title: 'Which database?', body: '', createdAt: 1 }]));
      act(() => { for (const s of sources) s.on['escalation.opened']?.({ data: '{}' }); });
      await waitFor(() => expect(made).toEqual(['one: claude-1 needs a decision — Which database?']), { timeout: 3000 });
    } finally { h.meta = null; vi.unstubAllGlobals(); }
  });
});

describe('Dashboard: back to a runner\'s worktree in another Focus', () => {
  it('opens it, in its Focus', async () => {
    h.ws = 'b';
    const spare = h.focuses.b!;
    h.focuses.b = [spare[0]!, { ...spare[1]!, members: ['remote:rn1:/srv/x'] }];
    h.remote.mockResolvedValue({ runners: [{ runnerId: 'rn1', name: 'box', online: true, error: null }], worktrees: [{
      runnerId: 'rn1', runnerName: 'box', wsBase: 'wss://rn1', remoteWsId: 'default', path: '/srv/x', name: 'x', branch: 'x', head: 'h',
      remoteRepoId: null, cloneUrl: null, localRepoId: 'r1', remoteRepoName: null,
    }] });
    const held = () => act(async () => { await new Promise((r) => setTimeout(r, 300)); }); // the history records a place that holds still
    try {
      renderIt();
      await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/other'));
      fireEvent.click(screen.getByRole('button', { name: 'Show Dashcam' }));
      fireEvent.click(await screen.findByRole('button', { name: 'x on box' }));
      await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/srv/x'));
      await held();
      fireEvent.click(screen.getByRole('button', { name: 'Switch to Other' }));
      await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/b/other'));
      await held();
      fireEvent.keyDown(window, { key: '[', ctrlKey: true });
      await waitFor(() => expect(screen.getByTestId('inline-hub')).toHaveTextContent('/srv/x'));
      expect(JSON.parse(localStorage.getItem('strado:active-focus-by-ws')!).b).toBe('fb2');
    } finally { h.focuses.b = spare; }
  });
});

describe('Dashboard: ⇧⌘N with the sidebar hidden', () => {
  it('still opens the New focus window', async () => {
    renderIt();
    await screen.findByRole('button', { name: /^Switch workspace/ });
    fireEvent.keyDown(window, { key: 'b', metaKey: true });
    act(() => { window.dispatchEvent(new CustomEvent('strado:new-focus', { detail: { name: 'Dashcam' } })); });
    expect(await screen.findByRole('textbox', { name: 'What are you working on?' })).toHaveValue('Dashcam');
  });
});
