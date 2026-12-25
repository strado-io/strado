import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TerminalView reads intercom state for the focused tab's escalation banner;
// these tests mount it without the provider, so stub a quiet, "loaded" context.
vi.mock('../contexts/IntercomContext', () => ({
  useIntercom: () => ({
    peers: [], loaded: true, error: null,
    refresh: vi.fn(),
  }),
}));

// window.strado must exist BEFORE TerminalView is imported: isElectron is a
// module-level const, and the Browser tab surfaces only inside Electron.
const { previewMock, devtoolsMock } = vi.hoisted(() => {
  const preview = vi.fn((...args: unknown[]) => Promise.resolve(args[0] === 'open' ? 42 : undefined));
  const devtools = vi.fn((..._args: unknown[]) => Promise.resolve(true));
  (globalThis as unknown as { window: { strado?: unknown } }).window.strado = {
    preview,
    devtools,
  };
  return { previewMock: preview, devtoolsMock: devtools };
});

// --- Mock xterm so jsdom (no canvas) can run ---
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    open = vi.fn();
    loadAddon = vi.fn();
    attachCustomKeyEventHandler = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    parser = { registerCsiHandler: vi.fn() };
    registerLinkProvider = vi.fn();
    write = vi.fn();
    onData() {
      return { dispose: vi.fn() };
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = vi.fn(); } }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss = vi.fn(); dispose = vi.fn(); } }));
vi.mock('@xterm/addon-unicode-graphemes', () => ({ UnicodeGraphemesAddon: class { dispose = vi.fn(); } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => ({ workspace: { id: 'default' } }),
}));

vi.mock('../eventStream', () => ({
  subscribeWorktrees: () => () => {},
  subscribeLogs: () => () => {},
}));

vi.mock('../api', () => ({
  ApiClientError: class extends Error {},
  api: {
    envCheck: vi.fn().mockResolvedValue([]),
    kb: {
      files: vi.fn().mockResolvedValue({ files: [], truncated: false }),
      file: vi.fn().mockResolvedValue({ content: '', size: 0, mtimeMs: 0 }),
    },
    worktrees: {
      killSession: vi.fn().mockResolvedValue(undefined),
      sessionBusy: vi.fn().mockResolvedValue({ busy: false }),
      start: vi.fn().mockResolvedValue({}),
      stop: vi.fn().mockResolvedValue(undefined),
      setEnvProfile: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      logs: vi.fn().mockResolvedValue({ lines: [] }),
      upload: vi.fn(),
      list: vi.fn().mockResolvedValue([]),
      mergeRequests: vi.fn().mockResolvedValue({ kind: 'absent' }),
      git: {
        changes: vi.fn().mockResolvedValue({ files: [] }),
        branches: vi.fn().mockResolvedValue({ branches: [] }),
        branchChanges: vi.fn().mockResolvedValue({ base: '', baseBranch: 'main', files: [] }),
        diff: vi.fn().mockResolvedValue({ diff: '' }),
        remotes: vi.fn().mockResolvedValue({ remotes: [] }),
      },
    },
    repos: { list: vi.fn().mockResolvedValue([]) },
    runners: {
      list: vi.fn().mockResolvedValue({ runners: [] }),
      socketTicket: vi.fn().mockResolvedValue({ ticket: 't'.repeat(48), expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), wsBase: '', httpBase: '' }),
      rpc: vi.fn(),
      forwards: {
        open: vi.fn().mockResolvedValue({ runnerId: 'run1', remotePort: 3000, localPort: 51234, url: 'http://127.0.0.1:51234', startedAt: new Date(0).toISOString() }),
        list: vi.fn().mockResolvedValue({ forwards: [] }),
        close: vi.fn().mockResolvedValue(undefined),
      },
    },
    usage: {
      accounts: vi.fn().mockResolvedValue([{
        agent: 'claude', measuredAt: 0, accountLabel: 'dev@example.com', plan: 'TEAM',
        credentialSource: 'Keychain', quotaStatus: 'official',
        windows: [{ label: 'Session (5h)', usedPercent: 40, resetsAt: null }],
      }]),
    },
  },
}));

class FakeWS {
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send() {}
  close = vi.fn();
}

import { TerminalView } from './TerminalView';
import type { Worktree } from '../types';
// Tab lookups: the strip only (a pane card's header repeats the tab's title).
const strip = () => within(screen.getByTestId('tab-segments'));

const worktree = {
  path: '/Users/me/repo.worktrees/FD-1',
  repoId: 'r', branch: 'FD-1', head: 'abc', prunable: false, tracked: true,
  meta: { ticketId: 'FD-1', title: 'T', repoId: 'r', linkedFrom: null, linkedAt: null, port: null, env: {}, lastStartedAt: null },
  process: { status: 'idle', pid: null, startedAt: null, port: null, detectedUrl: null, exitCode: null },
} as unknown as Worktree;

beforeEach(() => {
  localStorage.clear();
  previewMock.mockClear();
  devtoolsMock.mockClear();
  (globalThis as any).WebSocket = FakeWS;
  (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
  (Element.prototype as any).scrollTo = vi.fn();
});
afterEach(() => { vi.clearAllMocks(); });

describe('remote browser tab default URL', () => {
  it('heals a blank remote browser tab once the port forward comes up', async () => {
    const remoteWt = {
      ...worktree,
      path: '/home/strado/repos/site.worktrees/t1',
      remote: { runnerId: 'run1', runnerName: 'runner-dev', wsBase: 'wss://run1.r.strado.io', wsId: 'w1' },
      process: { status: 'running', pid: 12, startedAt: null, port: 3000, detectedUrl: null, exitCode: null },
    } as unknown as Worktree;
    const P = remoteWt.path;
    // Browser tab was opened before the forward existed: 'about:blank' stuck.
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado:browser-urls', JSON.stringify({ [P]: 'about:blank' }));
    render(<TerminalView worktree={remoteWt} onClose={() => {}} />);

    // Once forwards.open resolves, the tab must point at the forwarded local
    // port — state, persistence, and the live view.
    await vi.waitFor(() => {
      const nav = previewMock.mock.calls.find((c) => c[0] === 'navigate' && c[1] === P);
      expect(nav).toBeTruthy();
      expect((nav![2] as { url?: string }).url).toBe('http://127.0.0.1:51234/');
      expect(JSON.parse(localStorage.getItem('strado:browser-urls') ?? '{}')[P]).toBe('http://127.0.0.1:51234/');
    });
  });
});

describe('browser tab close → add', () => {
  it('forgets the closed tab URL so a new tab starts fresh, not on the closed page', async () => {
    const P = worktree.path;
    const PK2 = `${P}\0browser:2`;
    // Restored session: Browser 1 + Browser 2 open, Browser 2 deep in an app.
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado:browser-tab-ids', JSON.stringify({ [P]: ['2'] }));
    localStorage.setItem(
      'strado:browser-urls',
      JSON.stringify({ [P]: 'http://localhost:3000', [PK2]: 'http://localhost:5555/deep/page' }),
    );
    render(<TerminalView worktree={worktree} onClose={() => {}} />);

    // Close Browser 2 — its URL must be forgotten everywhere.
    fireEvent.click(screen.getByLabelText('Close Browser 2 session'));
    await vi.waitFor(() => {
      expect(JSON.parse(localStorage.getItem('strado:browser-urls') ?? '{}')).not.toHaveProperty(PK2);
    });

    // Add a NEW browser tab: the lowest unused id is 2 again. With no running
    // dev server it must show Strado's clean start state, not the closed page
    // and not a guessed localhost:3000 error.
    fireEvent.click(screen.getByLabelText('New session'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Browser' }));
    const start = await screen.findByTestId('browser-start-2');
    expect(start).toHaveTextContent('Open a preview');
    expect(screen.getByTestId('browser-pane-2').querySelector('input')).toHaveValue('');
    expect(previewMock.mock.calls.find((c) => c[0] === 'open' && c[1] === PK2)).toBeUndefined();
  });
});

describe('browser tab identity', () => {
  const P = worktree.path;
  const PK2 = `${P}\0browser:2`;

  it('comes back to Browser 2 when Browser 1 is closed', () => {
    localStorage.setItem('strado:browser-tab-ids', JSON.stringify({ [P]: ['2'] }));
    localStorage.setItem('strado.activeTab', JSON.stringify({ [P]: 'browser:2' }));
    render(<TerminalView worktree={worktree} onClose={() => {}} />);
    expect(document.querySelector('[data-tab-key="browser:2"]')).toHaveAttribute('data-active', 'true');
    expect(strip().queryByText('Shell')).not.toBeInTheDocument();
  });

  it('a new tab does not wear the closed tab\'s title', async () => {
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado:browser-tab-ids', JSON.stringify({ [P]: ['2'] }));
    localStorage.setItem('strado:browser-meta', JSON.stringify({ [PK2]: { title: 'GitHub' } }));
    render(<TerminalView worktree={worktree} onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText('Close GitHub session'));
    await vi.waitFor(() => expect(screen.queryByText('GitHub')).not.toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('New session'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Browser' }));
    expect(strip().getByText('Browser 2')).toBeInTheDocument();
  });

  it('says cookies are cleared only when they were', async () => {
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado.activeTab', JSON.stringify({ [P]: 'browser:1' }));
    render(<TerminalView worktree={worktree} onClose={() => {}} />);
    const clear = async (result: boolean) => {
      previewMock.mockResolvedValueOnce(result as never);
      fireEvent.click(screen.getByLabelText('Browser actions'));
      await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Clear Cookies' })); });
    };
    await clear(false);
    expect(screen.queryByText('Cookies cleared')).not.toBeInTheDocument();
    expect(screen.getByText('Nothing to clear')).toBeInTheDocument();
    await clear(true);
    expect(screen.getByText('Cookies cleared')).toBeInTheDocument();
  });
});

describe('browser start page', () => {
  it('does not guess localhost:3000 when the worktree has no running server', async () => {
    // Also migrate the exact fallback persisted by older Strado builds.
    localStorage.setItem('strado:browser-urls', JSON.stringify({ [worktree.path]: 'http://localhost:3000/' }));
    render(<TerminalView worktree={worktree} mode="shell" onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText('New session'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Browser' }));

    expect(await screen.findByTestId('browser-start-1')).toHaveTextContent("start this worktree's dev server");
    expect(previewMock.mock.calls.find((c) => c[0] === 'open' && c[1] === worktree.path)).toBeUndefined();
  });
});

describe('browser split panes', () => {
  it('docks Browser beside a shell and exposes the split marker and full-tab action', async () => {
    const P = worktree.path;
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    render(
      <TerminalView
        worktree={{
          ...worktree,
          hasShellSession: true,
          shellSessions: ['1'],
          process: { status: 'running', pid: 12, startedAt: null, port: 3000, detectedUrl: 'http://localhost:3000', exitCode: null },
        } as Worktree}
        mode="shell"
        onClose={() => {}}
      />,
    );

    const shell = strip().getByText('Shell').closest<HTMLElement>('[data-tab-key]')!;
    const browser = screen.getByText('Browser').closest<HTMLElement>('[data-tab-key]')!;
    const pane = screen.getByTestId('pane-host');
    vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue({
      x: 10, y: 0, left: 10, top: 0, right: 70, bottom: 30, width: 60, height: 30,
      toJSON: () => ({}),
    });
    vi.spyOn(browser, 'getBoundingClientRect').mockReturnValue({
      x: 72, y: 0, left: 72, top: 0, right: 152, bottom: 30, width: 80, height: 30,
      toJSON: () => ({}),
    });
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 40, left: 0, top: 40, right: 800, bottom: 640, width: 800, height: 600,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(browser, { button: 0, pointerId: 3, clientX: 110, clientY: 15 });
    fireEvent.pointerMove(browser, { pointerId: 3, clientX: 790, clientY: 320 });
    fireEvent.pointerUp(browser, { pointerId: 3, clientX: 790, clientY: 320 });

    expect(screen.getByTestId('pane-split')).toHaveAttribute('data-split-dir', 'row');
    // The two tabs are now one group tab in the strip, and it is the shown one.
    const group = screen.getByTestId('tab-group');
    expect(group).toHaveAttribute('data-group-index', '0');
    expect(group).toHaveAttribute('data-active', 'true');
    expect(group).toHaveTextContent('Shell · Browser');
    expect(screen.queryByLabelText('Split tab group')).not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByTestId('browser-pane-1')).not.toHaveClass('hidden'));
    expect(screen.getByRole('button', { name: 'Open Browser as full tab' })).toBeInTheDocument();
    expect(previewMock.mock.calls.some((call) => call[0] === 'open' && call[1] === P)).toBe(true);
  });
});

describe('renderer modal visibility', () => {
  it('detaches the native preview while a parent modal is open and restores it after close', async () => {
    const P = worktree.path;
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado:browser-urls', JSON.stringify({ [P]: 'https://example.test' }));
    localStorage.setItem('strado.activeTab', JSON.stringify({ [P]: 'browser:1' }));

    const view = render(<TerminalView worktree={worktree} onClose={() => {}} modalOpen={false} />);
    await vi.waitFor(() => {
      expect(previewMock.mock.calls.some((c) => c[0] === 'open' && c[1] === P)).toBe(true);
    });

    previewMock.mockClear();
    view.rerender(<TerminalView worktree={worktree} onClose={() => {}} modalOpen />);
    await vi.waitFor(() => {
      expect(previewMock.mock.calls.some((c) => c[0] === 'thumb' && c[1] === P)).toBe(true);
      expect(previewMock.mock.calls.some((c) => c[0] === 'hide' && c[1] === P)).toBe(true);
    });

    previewMock.mockClear();
    view.rerender(<TerminalView worktree={worktree} onClose={() => {}} modalOpen={false} />);
    await vi.waitFor(() => {
      expect(previewMock.mock.calls.some((c) => c[0] === 'open' && c[1] === P)).toBe(true);
    });
  });
});

describe('docked DevTools tab switching', () => {
  it('parks and restores the existing frontend instead of recreating it', async () => {
    const P = worktree.path;
    const wtWithShell = { ...worktree, hasShellSession: true, shellSessions: ['1'] } as Worktree;
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    localStorage.setItem('strado:browser-urls', JSON.stringify({ [P]: 'https://example.test' }));
    localStorage.setItem('strado.activeTab', JSON.stringify({ [P]: 'browser:1' }));
    render(<TerminalView worktree={wtWithShell} onClose={() => {}} />);

    await vi.waitFor(() => {
      expect(previewMock.mock.calls.some((c) => c[0] === 'open' && c[1] === P)).toBe(true);
    });
    // Flush BrowserPreviewPane.onReady -> previewIds before invoking the dock
    // action, which reads the current target id synchronously from a ref.
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('DevTools'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Dock to bottom' }));
    await vi.waitFor(() => {
      expect(devtoolsMock.mock.calls.some((c) => c[0] === 'dock' && c[1] === 42)).toBe(true);
    });

    devtoolsMock.mockClear();
    fireEvent.click(screen.getByText('Shell'));
    await vi.waitFor(() => {
      expect(devtoolsMock.mock.calls.some((c) => c[0] === 'hide' && c[1] === 42)).toBe(true);
    });
    expect(devtoolsMock.mock.calls.some((c) => c[0] === 'undock')).toBe(false);

    devtoolsMock.mockClear();
    fireEvent.click(screen.getByText('Browser'));
    await vi.waitFor(() => {
      expect(devtoolsMock.mock.calls.some((c) => c[0] === 'show' && c[1] === 42)).toBe(true);
    });
    expect(devtoolsMock.mock.calls.some((c) => c[0] === 'dock')).toBe(false);
  });
});

describe('browser tab closed elsewhere', () => {
  it('drops the Browser tab when Settings → Sessions closes it, without a reload', async () => {
    const P = worktree.path;
    localStorage.setItem('strado:browser-tabs', JSON.stringify([P]));
    render(
      <TerminalView worktree={{ ...worktree, hasShellSession: true, shellSessions: ['1'] } as Worktree} mode="shell" onClose={() => {}} />,
    );
    expect(screen.getByText('Browser')).toBeInTheDocument();
    const { rememberBrowserTab } = await import('../hooks/browserTabs');
    act(() => rememberBrowserTab(P, false));
    await vi.waitFor(() => expect(screen.queryByText('Browser')).not.toBeInTheDocument());
  });
});

