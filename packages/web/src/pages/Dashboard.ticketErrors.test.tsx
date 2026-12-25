import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { publishTickets } from '../hooks/tickets';

vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => ({
    workspace: { id: 'default', name: 'Default', color: 'zinc', icon: 'DF', defaultPortBase: 3000, logDir: null },
    allWorkspaces: [],
    switchTo: vi.fn(),
  }),
}));
// Dashboard now reads intercom state for the escalation badge/notification;
// these tests don't exercise Intercom, so stub a quiet, "loaded" context.
vi.mock('../contexts/IntercomContext', () => ({
  useIntercom: () => ({
    peers: [], loaded: true, error: null,
    refresh: vi.fn(),
  }),
}));

const ticketsIssues = vi.fn();
vi.mock('../api', () => ({
  api: {
    repos: { list: vi.fn().mockResolvedValue([{ id: 'r1', name: 'Repo One' }]) },
    worktrees: { list: vi.fn().mockResolvedValue([
      { path: '/wt/ENG-45', repoId: 'r1', branch: 'eng-45', meta: { ticketId: 'ENG-45', ticketProvider: 'linear' },
        process: { status: 'idle' }, tracked: true },
    ]) },
    jira: { status: vi.fn().mockResolvedValue({ configured: false, baseUrl: null }) },
    tickets: {
      providers: vi.fn().mockResolvedValue([{ provider: 'linear', configured: true, label: 'Linear' }]),
      issues: (...a: unknown[]) => ticketsIssues(...a),
      linearConfig: vi.fn().mockResolvedValue({ connected: true, workspaceName: 'Acme' }),
    },
    org: { get: vi.fn().mockRejectedValue(new Error('no Strado account on this machine')) },
  },
}));
vi.mock('./TerminalView', () => ({
  TerminalView: () => <div data-testid="inline-hub" />,
}));

import { Dashboard } from './Dashboard';

const noop = vi.fn();
function renderDashboard() {
  return render(
    <Dashboard
      onNewWorktree={noop}
      onMenu={noop} onOpenDiff={noop}
      onCloseOverlays={noop} onDeleteWorktree={noop}
      update={{ phase: 'idle', info: null, progress: 0, error: null, mode: 'swap' as const, onUpdate: noop, onInstall: noop, onDismiss: noop }}
    />,
  );
}

describe('Dashboard ticket provider errors', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('strado:sidebar-collapsed:v2', '0'); // drives the sidebar
    ticketsIssues.mockReset();
    publishTickets({ configured: [] }); // the store outlives a test
  });

  it('renders a reconnect banner for a provider whose poll failed', async () => {
    ticketsIssues.mockResolvedValue({ issues: {}, missing: [], errors: { linear: 'Linear rejected the token' } });
    renderDashboard();
    await screen.findByRole('heading', { name: 'What do you want to do?' }); // the tree has loaded

    expect(await screen.findByText(/Linear connection failed/)).toBeInTheDocument();

    // clicking it opens the same settings modal other Dashboard affordances use
    fireEvent.click(screen.getByText(/Linear connection failed/));
    expect(await screen.findByText('Connections')).toBeInTheDocument();
  });

  it('clears the banner once a later poll comes back clean', async () => {
    ticketsIssues.mockResolvedValue({ issues: {}, missing: [], errors: { linear: 'Linear rejected the token' } });
    renderDashboard();
    await screen.findByRole('heading', { name: 'What do you want to do?' }); // the tree has loaded
    expect(await screen.findByText(/Linear connection failed/)).toBeInTheDocument();

    // the recovered poll's response replaces the stale error wholesale — this
    // is exactly what the Dashboard's own poll effect publishes once the
    // batch endpoint stops reporting the provider as failing.
    act(() => publishTickets({ issues: {}, missing: [], providerErrors: {} }));
    await waitFor(() => expect(screen.queryByText(/Linear connection failed/)).not.toBeInTheDocument());
  });

  it('starts asking for ticket statuses when a provider is connected later, in Settings', async () => {
    ticketsIssues.mockResolvedValue({ issues: {}, missing: [], errors: {} });
    const { api } = await import('../api');
    vi.mocked(api.tickets.providers).mockResolvedValueOnce([]);
    renderDashboard();
    await screen.findByRole('heading', { name: 'What do you want to do?' });
    expect(ticketsIssues).not.toHaveBeenCalled();
    act(() => publishTickets({ configured: ['linear'] })); // as Settings' Linear section does
    await waitFor(() => expect(ticketsIssues).toHaveBeenCalled());
  });

  it('does not render a banner when the batch has no errors', async () => {
    ticketsIssues.mockResolvedValue({ issues: {}, missing: [], errors: {} });
    renderDashboard();
    await screen.findByRole('heading', { name: 'What do you want to do?' }); // the tree has loaded
    await waitFor(() => expect(ticketsIssues).toHaveBeenCalled());
    expect(screen.queryByText(/connection failed/)).not.toBeInTheDocument();
  });
});
