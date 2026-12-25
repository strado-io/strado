import { vi } from 'vitest';

// Fakes the TerminalView test files share, for their vi.mock factories:
//   vi.mock('../api', async () => (await import('./terminalTestKit')).hubApi());
// Never import TerminalView here: it reads window.strado once, when first
// imported, and some of these files set that up before.

/** xterm needs a canvas, which jsdom lacks. */
export const xterm = {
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
};

/** The hub reads the intercom peers: none, loaded. */
export const intercom = {
  useIntercom: () => ({ peers: [], loaded: true, error: null, refresh: vi.fn() }),
};

type Fakes = Record<string, unknown>;

/** A quiet server with nothing on it; `over` replaces single calls. */
export const hubApi = (over: { worktrees?: Fakes; runners?: Fakes } = {}) => ({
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
      patch: vi.fn().mockResolvedValue({}),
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
      ...over.worktrees,
    },
    repos: { list: vi.fn().mockResolvedValue([]) },
    runners: {
      socketTicket: vi.fn().mockResolvedValue({ ticket: 't'.repeat(48), expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), wsBase: 'wss://run1.r.strado.io', httpBase: 'https://run1.r.strado.io' }),
      rpc: vi.fn(),
      forwards: {
        open: vi.fn().mockResolvedValue({ runnerId: 'run1', remotePort: 3000, localPort: 51234, url: 'http://127.0.0.1:51234', startedAt: new Date(0).toISOString() }),
        list: vi.fn().mockResolvedValue({ forwards: [] }),
        close: vi.fn().mockResolvedValue(undefined),
      },
      ...over.runners,
    },
  },
});

/** A socket that is open and says nothing. */
export class FakeWS {
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send() {}
  close = vi.fn();
}

const rect = (left: number, top: number, width: number, height: number) =>
  ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) });
/** Where the strip's tabs and a pane are, for drag tests: jsdom lays nothing out. */
export const mockTabRect = (el: Element, left: number) => { vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(left, 0, 70, 30)); };
export const mockPaneRect = (el: Element) => { vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(0, 40, 800, 600)); };
