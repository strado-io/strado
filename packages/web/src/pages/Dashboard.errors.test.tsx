import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What the Dashboard does when a request fails: say so, and recover.
const h = vi.hoisted(() => ({ repos: vi.fn(), worktrees: vi.fn(), stop: vi.fn(), setActive: vi.fn() }));
vi.mock('../contexts/IntercomContext', () => ({ useIntercom: () => ({ peers: [], loaded: true, error: null }) }));
vi.mock('../api', () => ({
  api: {
    workspaces: {
      list: async () => ({ workspaces: ['Alpha', 'Beta'].map((name) => ({ id: name, name, color: '#334455', icon: name[0], defaultPortBase: 3000, logDir: null })) }),
      setActive: h.setActive,
    },
    focuses: { list: async () => [] },
    repos: { list: h.repos },
    worktrees: { list: h.worktrees, stop: h.stop },
    jira: { status: async () => ({ configured: false, baseUrl: null }) },
    intercom: { stations: async () => ({ stations: [], orphanCalls: [] }) },
    tickets: { providers: async () => [], issues: async () => ({ issues: {}, missing: [], errors: {} }) },
    runners: { remoteWorktrees: async () => ({ runners: [], worktrees: [] }) },
  },
}));
vi.mock('./TerminalView', () => ({ TerminalView: () => <div data-testid="inline-hub" /> }));

import { WorkspaceProvider } from '../contexts/WorkspaceContext';
import { __resetFocuses } from '../hooks/useFocuses';
import { dashboard } from './dashboardTestHelp';

function App() {
  const [ws, setWs] = useState('Alpha');
  return <WorkspaceProvider wsId={ws} onSwitchTo={setWs}>{dashboard()}</WorkspaceProvider>;
}
const home = () => screen.findByRole('heading', { name: 'What do you want to do?' });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('strado:onboarding-welcomed', '1');
  localStorage.setItem('strado:sidebar-collapsed:v2', '0');
  __resetFocuses();
  h.repos.mockReset().mockResolvedValue([{ id: 'r1', name: 'Repo One', path: '/r1' }]);
  h.worktrees.mockReset().mockResolvedValue([
    { path: '/wt/one', repoId: 'r1', branch: 'one', meta: null, tracked: true, process: { status: 'running', pid: 7, port: 3000 } },
  ]);
  h.stop.mockReset();
  h.setActive.mockReset().mockResolvedValue(undefined);
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => { vi.useRealTimers(); });

describe('Dashboard: when a request fails', () => {
  it('a first load that fails is tried again, and the banner goes once it works', async () => {
    h.repos.mockRejectedValueOnce(new Error('server restarting'));
    render(<App />);
    expect(await screen.findByText('server restarting')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await home();
    expect(screen.queryByText('server restarting')).toBeNull();
  });

  it('a load error that was dismissed does not come back at the next retry', async () => {
    h.repos.mockRejectedValue(new Error('server restarting'));
    render(<App />);
    await screen.findByText('server restarting');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    const loads = h.repos.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(h.repos.mock.calls.length).toBeGreaterThan(loads);
    expect(screen.queryByText('server restarting')).toBeNull();
  });

  it('a failed action stays said while the list refreshes, until it is dismissed', async () => {
    h.stop.mockRejectedValue(new Error('could not stop it'));
    render(<App />);
    await home();
    fireEvent.click(await screen.findByRole('button', { name: /running/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Stop/ }));
    expect(await screen.findByText('could not stop it')).toBeInTheDocument();
    const loads = h.repos.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(h.repos.mock.calls.length).toBeGreaterThan(loads);
    expect(screen.getByText('could not stop it')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('could not stop it')).toBeNull();
  });

  it('a workspace switch from the command box that fails goes back and says so', async () => {
    // Refused a moment later, with the other workspace already on screen.
    h.setActive.mockImplementation(() => new Promise((_, reject) => { setTimeout(() => reject(new Error('server down')), 50); }));
    render(<App />);
    await home();
    fireEvent.change(screen.getByLabelText('Global search'), { target: { value: 'Beta' } });
    fireEvent.click(await screen.findByText('Beta', { selector: 'span' }));
    expect(await screen.findByText('Could not switch to that workspace: server down')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Switch workspace, current: Alpha/ })).toBeInTheDocument());
  });
});
