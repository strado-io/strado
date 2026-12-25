import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../contexts/IntercomContext', async () => (await import('./terminalTestKit')).intercom);

vi.mock('@xterm/xterm', async () => (await import('./terminalTestKit')).xterm);
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = vi.fn(); } }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss = vi.fn(); dispose = vi.fn(); } }));
vi.mock('@xterm/addon-unicode-graphemes', () => ({ UnicodeGraphemesAddon: class { dispose = vi.fn(); } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => ({ workspace: { id: 'default' } }),
}));

vi.mock('../eventStream', () => ({
  subscribeWorktrees: () => () => {},
}));

const killSession = vi.fn().mockResolvedValue(undefined);
const killRemoteSession = vi.fn().mockResolvedValue({ ok: true });
const runnerRpc = vi.fn();
const localStart = vi.fn().mockResolvedValue({});
const localStop = vi.fn().mockResolvedValue(undefined);
const startRun = vi.fn();
const stopRun = vi.fn();
vi.mock('../api', async () => (await import('./terminalTestKit')).hubApi({
  worktrees: {
    killSession: (...a: unknown[]) => killSession(...a),
    start: (...a: unknown[]) => localStart(...a),
    stop: (...a: unknown[]) => localStop(...a),
  },
  runners: {
    rpc: (...a: unknown[]) => runnerRpc(...a),
    killRemoteSession: (...a: unknown[]) => killRemoteSession(...a),
    startRun: (...a: unknown[]) => startRun(...a),
    stopRun: (...a: unknown[]) => stopRun(...a),
  },
}));

import { TerminalView } from './TerminalView';
import { FakeWS } from './terminalTestKit';
import type { Worktree } from '../types';

const remoteWt = {
  path: '/home/strado/repos/site.worktrees/t1',
  remote: { runnerId: 'run1', runnerName: 'runner-dev', wsBase: 'wss://run1.r.strado.io', wsId: 'rw' },
  repoId: 'site', branch: 't1', head: 'abc', prunable: false, tracked: true,
  meta: null,
  process: { status: 'idle', pid: null, startedAt: null, port: null, detectedUrl: null, exitCode: null },
  hasShellSession: true,
  shellSessions: ['1', '2'],
} as unknown as Worktree;

// The runner row the poll returns — a snapshot that STILL lists shell 2
// (taken before the kill landed, or the kill hasn't happened at all).
const staleRow = {
  ...remoteWt,
  claudeStatusById: {}, codexStatusById: {}, opencodeStatusById: {},
  claudeSessions: [], codexSessions: [], opencodeSessions: [],
};

beforeEach(() => {
  localStorage.clear();
  killSession.mockClear();
  killRemoteSession.mockClear();
  runnerRpc.mockReset();
  (globalThis as any).WebSocket = FakeWS;
  (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
});
afterEach(() => { vi.clearAllMocks(); });

describe('remote hub tab highlight', () => {
  it('highlights the active tab on mount (identity includes the runner on both sides)', async () => {
    runnerRpc.mockImplementation(async (_runnerId: string, path: string) =>
      path.includes('/repos') ? { repos: [] } : { worktrees: [staleRow] });
    render(<TerminalView worktree={remoteWt} onClose={() => {}} />);
    // The initial active tab is Shell 1. Its strip entry must carry the
    // active style — sameTab() compares runner identity, so a runner-stamped
    // `active` against a runner-less strip tab highlights nothing.
    const wrapper = screen.getByLabelText('Close Shell session').closest('[data-tab-key]');
    expect(wrapper).toHaveAttribute('data-active', 'true');
  });
});

describe('closing a shell on a remote worktree', () => {
  it('kills the session on the RUNNER and a stale poll snapshot cannot resurrect the tab', async () => {
    // The poll resolves only when we release it, so the test controls whether
    // the stale snapshot lands before or after the close.
    let releasePoll!: () => void;
    const gate = new Promise<void>((r) => { releasePoll = r; });
    runnerRpc.mockImplementation(async (_runnerId: string, path: string) => {
      if (path.includes('/repos')) return { repos: [] };
      await gate;
      return { worktrees: [staleRow] };
    });

    render(<TerminalView worktree={remoteWt} onClose={() => {}} />);
    // Both shells restored from the worktree row.
    expect(screen.getByLabelText('Close Shell 2 session')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Close Shell 2 session'));

    // The kill must target the runner via the kill-session proxy — not the
    // local server, which has never heard of this path.
    await vi.waitFor(() => {
      expect(killRemoteSession).toHaveBeenCalledWith('default', {
        runnerId: 'run1', remoteWsId: 'rw', path: remoteWt.path, mode: 'shell', id: '2',
      });
    });
    expect(killSession).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Close Shell 2 session')).not.toBeInTheDocument();

    // Now the stale snapshot lands, still listing shell 2 — the tab must NOT
    // come back (this is exactly the reopen-after-close bug).
    releasePoll();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByLabelText('Close Shell 2 session')).not.toBeInTheDocument();
  });
});

describe('a remote hub remembers and follows its tabs', () => {
  const rows = (row: Record<string, unknown>) => runnerRpc.mockImplementation(async (_runnerId: string, path: string) =>
    path.includes('/repos') ? { repos: [] } : { worktrees: [{ ...staleRow, ...row }] });
  const open = async (over: Partial<Worktree> = {}, mode?: 'shell') => {
    render(<TerminalView worktree={{ ...remoteWt, ...over } as Worktree} mode={mode} onClose={() => {}} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the first poll
  };
  const activeKey = () => document.querySelector('[data-tab-key][data-active]')?.getAttribute('data-tab-key');

  it('comes back to the tab it was left on', async () => {
    rows({ hasClaudeSession: true, claudeSessions: ['1'] });
    localStorage.setItem('strado.activeTab', JSON.stringify({ [remoteWt.path]: 'claude@run1:1' }));
    await open({ hasClaudeSession: true, claudeSessions: ['1'] });
    expect(activeKey()).toBe('claude@run1:1');
  });

  it('⌘→ goes to the tab used before this one', async () => {
    rows({ shellSessions: ['1', '2', '3'] });
    await open({ shellSessions: ['1', '2', '3'] });
    fireEvent.click(screen.getByText('Shell 2'));
    fireEvent.keyDown(window, { key: 'ArrowRight', metaKey: true });
    fireEvent.keyUp(window, { key: 'Meta' });
    expect(activeKey()).toBe('shell@run1:1');
  });

  it('drops the tabs of sessions that ended on the runner, and keeps one it has not listed yet', async () => {
    vi.useFakeTimers();
    try {
      rows({ hasClaudeSession: true, claudeSessions: ['1', '2'] });
      render(<TerminalView worktree={{ ...remoteWt, hasClaudeSession: true, claudeSessions: ['1', '2'] } as Worktree} mode="shell" onClose={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      fireEvent.click(screen.getByLabelText('New session'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Shell' }));
      rows({ shellSessions: ['1'], hasClaudeSession: false, claudeSessions: [] });
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      const keys = [...document.querySelectorAll('[data-tab-key]')].map((el) => el.getAttribute('data-tab-key'));
      expect(keys).toEqual(['shell@run1:1', 'shell@run1:3']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an agent closed and opened again when a poll from before its new session lands', async () => {
    vi.useFakeTimers();
    try {
      rows({ hasClaudeSession: true, claudeSessions: ['1'] });
      render(<TerminalView worktree={{ ...remoteWt, hasClaudeSession: true, claudeSessions: ['1'] } as Worktree} mode="shell" onClose={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const claude = () => document.querySelector('[data-tab-key="claude@run1:1"]');
      fireEvent.click(screen.getByLabelText('Close Claude session'));
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(claude()).toBeNull();
      fireEvent.click(screen.getByLabelText('New session'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Claude' }));
      expect(claude()).not.toBeNull();
      rows({ hasClaudeSession: false, claudeSessions: [] });
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(claude()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no workflow status control: this machine cannot change a runner worktree', async () => {
    localStorage.setItem('strado:hub-show-status', 'true');
    const meta = { ticketId: null, title: 'T', repoId: 'site' };
    rows({ meta });
    await open({ meta } as unknown as Partial<Worktree>);
    expect(screen.queryByLabelText('Workflow status')).not.toBeInTheDocument();
  });
});

describe('Run and Stop on a remote worktree', () => {
  const open = async () => {
    runnerRpc.mockImplementation(async (_runnerId: string, path: string) =>
      path.includes('/repos') ? { repos: [] } : { worktrees: [staleRow] });
    render(<TerminalView worktree={remoteWt} onClose={() => {}} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the first poll
  };

  it('go to the runner, never to this machine', async () => {
    startRun.mockResolvedValue({ status: 'running', port: 3000 });
    stopRun.mockResolvedValue(undefined);
    await open();
    fireEvent.click(screen.getByLabelText('Run'));
    expect(startRun).toHaveBeenCalledWith('run1', 'rw', remoteWt.path, undefined);
    fireEvent.click(await screen.findByLabelText('Stop'));
    expect(stopRun).toHaveBeenCalledWith('run1', 'rw', remoteWt.path);
    expect(await screen.findByLabelText('Run')).toBeInTheDocument();
    expect(localStart).not.toHaveBeenCalled();
    expect(localStop).not.toHaveBeenCalled();
  });

  it('asks before it replaces a run tab that is busy on the runner', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    startRun.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'CONFLICT' })).mockResolvedValue({ status: 'starting' });
    await open();
    fireEvent.click(screen.getByLabelText('Run'));
    await vi.waitFor(() => expect(startRun).toHaveBeenLastCalledWith('run1', 'rw', remoteWt.path, { force: true }));
    expect(ask).toHaveBeenCalledOnce();
    ask.mockRestore();
  });
});
