import { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import { WebglAddon } from '@xterm/addon-webgl';

// Server marker for a parked Claude tab (server/src/services/claudePark.ts).
const PARK_BANNER = '[strado:parked]';
import '@xterm/xterm/css/xterm.css';
import { api } from '../api';
import { attachDroppedImages } from '../hooks/terminalDrop';
import { APPEARANCE_CHANGE_EVENT } from '../hooks/useAppearance';
import { runIdOfTab } from '../lib/runTab';
import { isProgramSync, reprintHold, type ReprintHold } from '../lib/reprintHold';
import { isLayoutJump, isLayoutMoving, onLayoutSettled } from '../lib/layoutMotion';
import { findFileLinks } from '../lib/fileLinks';
import { SearchAddon } from '@xterm/addon-search';
import { TerminalSearchBar, filePickerKey, filesSearchKey, searchKey, type SearchPort } from './TerminalSearchBar';
import { AntigravityIcon, ClaudeIcon, CodexIcon, OpencodeIcon, PiIcon, ShellIcon } from './hub/icons';

const TRUE_BLACK_TERMINAL_THEME: ITheme = {
  background: '#000000', foreground: '#e5e5e5', cursor: '#f97f1b', cursorAccent: '#000000',
  selectionBackground: '#333333', selectionInactiveBackground: '#202020',
  black: '#000000', red: '#ef4444', green: '#22c55e', yellow: '#eab308',
  blue: '#3b82f6', magenta: '#a855f7', cyan: '#06b6d4', white: '#e5e5e5',
  brightBlack: '#737373', brightRed: '#f87171', brightGreen: '#4ade80', brightYellow: '#facc15',
  brightBlue: '#60a5fa', brightMagenta: '#c084fc', brightCyan: '#22d3ee', brightWhite: '#ffffff',
};

const GRAPHITE_TERMINAL_THEME: ITheme = {
  background: '#0b0c0f', foreground: '#dde0e6', cursor: '#f97f1b', cursorAccent: '#0b0c0f',
  selectionBackground: '#4b505c80', selectionInactiveBackground: '#2c303966',
  black: '#0b0c0f', red: '#f87171', green: '#34d399', yellow: '#fbbf24',
  blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#dde0e6',
  brightBlack: '#6b7280', brightRed: '#fca5a5', brightGreen: '#6ee7b7', brightYellow: '#fde68a',
  brightBlue: '#93c5fd', brightMagenta: '#d8b4fe', brightCyan: '#67e8f9', brightWhite: '#f7f8fa',
};

const AYU_DARK_TERMINAL_THEME: ITheme = {
  background: '#0f1419', foreground: '#bfbdb6', cursor: '#e6b450', cursorAccent: '#0f1419',
  selectionBackground: '#253340', selectionInactiveBackground: '#1b273380',
  black: '#0f1419', red: '#f07178', green: '#aad94c', yellow: '#e6b450',
  blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#dde0e6',
  brightBlack: '#6b7280', brightRed: '#fca5a5', brightGreen: '#6ee7b7', brightYellow: '#fde68a',
  brightBlue: '#93c5fd', brightMagenta: '#d8b4fe', brightCyan: '#67e8f9', brightWhite: '#f7f8fa',
};

const GITHUB_LIGHT_TERMINAL_THEME: ITheme = {
  background: '#fafafa', foreground: '#27272a', cursor: '#18181b', cursorAccent: '#fafafa',
  selectionBackground: '#f97f1b40', selectionInactiveBackground: '#a1a1aa40',
  black: '#18181b', red: '#dc2626', green: '#059669', yellow: '#a16207',
  blue: '#2563eb', magenta: '#9333ea', cyan: '#0891b2', white: '#f4f4f5',
  brightBlack: '#71717a', brightRed: '#ef4444', brightGreen: '#10b981', brightYellow: '#ca8a04',
  brightBlue: '#3b82f6', brightMagenta: '#a855f7', brightCyan: '#06b6d4', brightWhite: '#ffffff',
};

const DRACULA_TERMINAL_THEME: ITheme = {
  background: '#191a21', foreground: '#f8f8f2', cursor: '#bd93f9', cursorAccent: '#191a21',
  selectionBackground: '#44475a', selectionInactiveBackground: '#44475a80',
  black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c',
  blue: '#6272a4', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
  brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5',
  brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff',
};

const NORD_TERMINAL_THEME: ITheme = {
  background: '#242933', foreground: '#d8dee9', cursor: '#88c0d0', cursorAccent: '#242933',
  selectionBackground: '#434c5e', selectionInactiveBackground: '#3b425280',
  black: '#3b4252', red: '#bf616a', green: '#a3be8c', yellow: '#ebcb8b',
  blue: '#81a1c1', magenta: '#b48ead', cyan: '#88c0d0', white: '#e5e9f0',
  brightBlack: '#4c566a', brightRed: '#bf616a', brightGreen: '#a3be8c', brightYellow: '#ebcb8b',
  brightBlue: '#81a1c1', brightMagenta: '#b48ead', brightCyan: '#8fbcbb', brightWhite: '#eceff4',
};

/** The command bar has the keyboard: a pane becoming focused (a tab a command
 * opened or brought up) must not take it — you keep talking to Strado. */
function barHoldsKeyboard(): boolean {
  return document.activeElement instanceof HTMLElement && document.activeElement.dataset.stradoBar !== undefined;
}

/** The theme with the pane card's colour (`--pane-card`, "r g b") as its
 * background, so a terminal and its card read as one surface. */
// A drag's pause long enough to tell the pty the new size.
const PTY_RESIZE_SETTLE_MS = 120;
// The longest an agent pane shows its old frame waiting for the redraw.
const HOLD_MS = 150;

export function cardTerminalTheme(theme: ITheme): ITheme {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--pane-card').trim().split(/\s+/).map(Number);
  if (rgb.length !== 3 || rgb.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return theme;
  const hex = `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  return { ...theme, background: hex, ...(theme.cursorAccent ? { cursorAccent: hex } : {}) };
}

export function activeTerminalTheme(): ITheme {
  return cardTerminalTheme(baseTerminalTheme());
}

function baseTerminalTheme(): ITheme {
  switch (document.documentElement.dataset.appTheme) {
    case 'true-black': return TRUE_BLACK_TERMINAL_THEME;
    case 'ayu-dark': return AYU_DARK_TERMINAL_THEME;
    case 'dracula': return DRACULA_TERMINAL_THEME;
    case 'nord': return NORD_TERMINAL_THEME;
    case 'github-light': return GITHUB_LIGHT_TERMINAL_THEME;
    default: return GRAPHITE_TERMINAL_THEME;
  }
}

function terminalUsesLightTheme(): boolean {
  return document.documentElement.dataset.theme === 'light';
}

// Claude marks user-message rows with SGR 7 (reverse video). With a light
// terminal that literally swaps the dark foreground into the background,
// producing a nearly-black bar. Translate only that semantic highlight to the
// GitHub Light neutral selection colors; SGR 27 restores the defaults. Other
// agents and ordinary ANSI colors pass through unchanged.
export function renderClaudeLight(data: string): string {
  return data.replace(/\x1b\[([0-9;]*)m/g, (sequence, raw: string) => {
    const params = (raw || '0').split(';');
    if (!params.includes('7') && !params.includes('27')) return sequence;
    const translated: string[] = [];
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (param === '7') translated.push('48', '2', '228', '228', '231', '38', '2', '39', '39', '42');
      else if (param === '27') translated.push('49', '39');
      else if (param === '38' || param === '48' || param === '58') {
        // A colour: its own numbers follow (5;n or 2;r;g;b), and a 7 there is no code.
        const len = params[i + 1] === '5' ? 3 : params[i + 1] === '2' ? 5 : 1;
        translated.push(...params.slice(i, i + len));
        i += len - 1;
      } else translated.push(param);
    }
    return `\x1b[${translated.join(';')}m`;
  });
}

export function activeTerminalFont(): string {
  const setting = document.documentElement.dataset.terminalFont;
  if (setting === 'jetbrains') {
    return '"JetBrains Mono Variable", Menlo, Monaco, "Courier New", monospace';
  }
  if (setting === 'system-mono') {
    return 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  }
  return '"FiraCode Nerd Font", "Symbols Nerd Font", Menlo, Monaco, "Courier New", ' +
    '"Kohinoor Devanagari", "Devanagari Sangam MN", "Noto Sans Devanagari", monospace';
}

/**
 * Where a pane's pty actually lives, when it isn't this machine.
 *
 * `wsId`/`path` belong to the RUNNER and are opaque here — never validate or
 * rewrite them against local state. The socket goes straight to the relay:
 * routing terminal bytes through the local server would put every keystroke and
 * every token of agent output through the same process that enumerates every
 * worktree.
 */
export type RemoteTarget = {
  runnerId: string;
  /** `wss://<runnerId>.<relay domain>`, handed over by the server so nothing here hardcodes the domain. */
  wsBase: string;
  wsId: string;
  path: string;
};

export type PtyTab = {
  path: string;
  mode: 'claude' | 'codex' | 'opencode' | 'pi' | 'antigravity' | 'shell';
  id: string;
  remote?: RemoteTarget | null;
};

// opencode's "opentui" renderer probes the terminal for capabilities on
// startup and stalls on a blank frame until every probe is answered. xterm.js
// has no handler for these three, so it drops them silently and the TUI never
// finishes its handshake (renders blank in the app, fine in Warp which answers
// them). Reply here, back down the same pty socket the terminal writes to —
// negative/minimal replies are enough to unblock it, and no other TUI is harmed
// by receiving a "not supported" answer to a capability it queried.
// opencode's opentui measures the terminal's cell size at startup by emitting
// a Kitty "sized text" glyph (OSC 66: `\e]66;<meta>;<text>\e\\`) and then asking
// where the cursor landed (`\e[6n`). xterm.js 6.0 has no OSC 66 handler, so it
// drops the glyph, the cursor never advances, and opentui reads a zero-width
// cell — it then computes a degenerate grid and paints nothing (blank in the
// app, fine in Warp which implements OSC 66). We can't answer this with a
// parser OSC handler: writing the glyph from inside the handler queues it
// asynchronously, so it wouldn't have advanced the cursor by the time the
// `\e[6n` later in the SAME chunk is answered. Instead rewrite the probe in the
// byte stream into its plain-text payload, which xterm renders inline and which
// advances the cursor synchronously. opentui only uses OSC 66 for this startup
// measurement (its actual UI is drawn with ordinary cursor+SGR escapes), and
// the whole probe burst arrives in one pty message, so a stream rewrite is
// exact here. Terminator is BEL or ST; metadata carries no bare ';'.
function renderSizedText(data: string): string {
  return data.replace(/\x1b\]66;[^;\x1b\x07]*;([^\x1b\x07]*)(?:\x07|\x1b\\)/g, '$1');
}

function answerCapabilityProbes(data: string, ws: WebSocket | null) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const send = (s: string) => ws.send(JSON.stringify({ type: 'data', data: s }));
  // XTGETTCAP (DCS + q <hex-caps> ST): answer "unsupported" for the request.
  const xtgettcap = /\x1bP\+q([0-9A-Fa-f;]*)\x1b\\/g;
  let m: RegExpExecArray | null;
  while ((m = xtgettcap.exec(data))) send(`\x1bP0+q${m[1]}\x1b\\`);
  // XTVERSION (CSI > q): report a name so version-gated code paths degrade.
  if (/\x1b\[>0?q/.test(data)) send('\x1bP>|Strado\x1b\\');
  // Kitty keyboard protocol query (CSI ? u): report "no flags / unsupported".
  if (/\x1b\[\?u/.test(data)) send('\x1b[?0u');
}

// One live pty surface: its own xterm instance + terminal WebSocket, with
// reconnect, fit, drop-to-attach and the "Starting…" overlay. Extracted from
// TerminalView so a split layout can mount several at once — each pane owns
// its session for the pane's lifetime.
/** ⌘ is the shortcut modifier: the desktop app on macOS, or a Mac browser. */
const isMac = () => window.strado?.platform === 'darwin' || /Mac/i.test(navigator.platform);

export function XtermPane({ wsId, tab, focused, visible = true, onFocus, onOpenFile, knownFiles }: {
  wsId: string;
  tab: PtyTab;
  /** the focused pane receives keyboard focus when it (re)connects */
  focused: boolean;
  /** hidden cached panes stay connected but must not fit against a 0x0 box */
  visible?: boolean;
  /** pointer went down inside this pane — make it the active one */
  onFocus?: () => void;
  /** ⌘-click (Ctrl-click off a Mac) on a worktree file path in the output. */
  onOpenFile?: (link: { path: string; line?: number }) => void;
  /** The worktree's files, when known: then only paths that exist are links. */
  knownFiles?: () => Set<string> | undefined;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<Terminal | null>(null);
  // The size this socket was last told: a resize to the same cols and rows is
  // not sent (every one reaches the pty as a SIGWINCH, and a TUI redraws).
  const sentSizeRef = useRef<string | null>(null);
  const outputRef = useRef<ReprintHold | null>(null);
  const sendSize = (socket: WebSocket, term: Terminal, cols = term.cols, rows = term.rows) => {
    const size = `${cols}x${rows}`;
    if (sentSizeRef.current === size) return;
    sentSizeRef.current = size;
    outputRef.current?.resized();
    socket.send(JSON.stringify({ type: 'resize', cols, rows }));
  };
  const fitRef = useRef<FitAddon | null>(null);
  // Find in the terminal: the addon (per built terminal), the bar, and ⌘F again refocusing an open bar.
  const searchRef = useRef<SearchAddon | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const openSearchRef = useRef(() => {});
  openSearchRef.current = () => { setSearchOpen(true); setSearchFocus((n) => n + 1); };
  const searchPort = useMemo<SearchPort>(() => ({
    findNext: (t, o) => { searchRef.current?.findNext(t, o); },
    findPrevious: (t, o) => { searchRef.current?.findPrevious(t, o); },
    clear: () => searchRef.current?.clearDecorations(),
    onResults: (cb) => {
      const sub = searchRef.current?.onDidChangeResults((r) => cb({ index: r.resultIndex, count: r.resultCount }));
      return () => sub?.dispose();
    },
  }), []);
  const [dragOver, setDragOver] = useState(false);
  // "Starting shell…" while the pty comes up — only when it takes longer than
  // a blink, so switching between live tabs doesn't flash it.
  const [connecting, setConnecting] = useState<PtyTab['mode'] | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  // Read at click/hover time by the link provider, which lives as long as the terminal.
  const fileLinksRef = useRef({ onOpenFile, knownFiles });
  fileLinksRef.current = { onOpenFile, knownFiles };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const startMode = tab.mode;
    const connectTimer = window.setTimeout(() => setConnecting(startMode), 250);
    let sawOutput = false;
    const settled = () => {
      if (sawOutput) return;
      sawOutput = true;
      window.clearTimeout(connectTimer);
      setConnecting(null);
      term.write('\x1b[?25h'); // cursor back; the pty's own state overrides
    };

    // Connection state, declared before buildTerm() so the per-terminal input
    // handler it wires can read the live socket at keystroke time.
    let ws: WebSocket | null = null;
    let disposed = false;
    // The pty process ended (server sent "[process exited]" then closed): a
    // deliberate end, so we do NOT reconnect — reconnecting would respawn it.
    let processExited = false;
    const runTab = !tab.remote && tab.mode === 'shell' && runIdOfTab(tab.id) !== null;
    // The server parked this idle Claude tab (no process; see the server's
    // claudePark.ts). Not an end and not a drop: stay put, and the next
    // keystroke reattaches with resume=1, which reopens the conversation.
    let parked = false;
    let resumeNext = false;
    let attempts = 0;
    let reconnectTimer: number | undefined;
    // Relay credential for a remote pane. Reusable until it expires, so one
    // ticket normally covers the pane's whole life including reconnects.
    let ticket: { value: string; expiresAt: number } | null = null;
    let authFailures = 0;

    // Per-terminal setup lives in buildTerm() so the ws handlers and fit
    // helpers can be defined against these bindings before the terminal exists.
    let term!: Terminal;
    let fit!: FitAddon;
    let dataSub: { dispose(): void } | undefined;
    let webglFrame = 0;

    const buildTerm = () => {
      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        // term.unicode is proposed API in xterm 6; without this the graphemes
        // addon below throws from activate() and takes the whole render with it.
        allowProposedApi: true,
        // xterm's default is 1,000 lines; ptyd keeps 2MB so a reload refills about this much.
        scrollback: 10_000,
        // Nerd Font first so devicons/powerline glyphs render; falls back to
        // plain monospace when it isn't installed. Devanagari/CJK families sit
        // AFTER the Latin monospaces on purpose — they also cover ASCII and would
        // otherwise win Latin glyphs and break the monospace grid.
        fontFamily: activeTerminalFont(),
        theme: activeTerminalTheme(),
        // opencode's opentui probes the terminal's pixel/char size (CSI 14t/16t/
        // 18t) at startup; xterm leaves these window-ops off by default. Report-
        // only, safe to enable.
        windowOptions: { getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true },
      });
      termRef.current = term;
      fit = new FitAddon();
      fitRef.current = fit;
      term.loadAddon(fit);
      // Find in the terminal (⌘F / Ctrl+F): the scrollback and the screen.
      try {
        const search = new SearchAddon();
        term.loadAddon(search);
        searchRef.current = search;
      } catch (err) {
        console.warn('[terminal] search unavailable', err);
      }
      // File paths in the output open in the Files tab. One row at a time: a
      // path the terminal wrapped onto the next row is not a link.
      term.registerLinkProvider({
        provideLinks(y, callback) {
          const { onOpenFile: open, knownFiles: files } = fileLinksRef.current;
          const row = open ? term.buffer.active.getLine(y - 1)?.translateToString(true) : undefined;
          if (!open || !row) return callback(undefined);
          const links = findFileLinks(row, { root: tab.path, files: files?.() });
          callback(links.length ? links.map((l) => ({
            range: { start: { x: l.start + 1, y }, end: { x: l.end, y } },
            text: l.text,
            decorations: { underline: true, pointerCursor: true },
            activate: (e: MouseEvent) => {
              if (!(isMac() ? e.metaKey : e.ctrlKey)) return;
              fileLinksRef.current.onOpenFile?.({ path: l.path, ...(l.line ? { line: l.line } : {}) });
            },
          })) : undefined);
        },
      });
      // Grapheme clustering (Unicode 15) so Devanagari spacing matras stay in one
      // cell. Guarded: experimental upstream, and a throw here runs inside render.
      try {
        term.loadAddon(new UnicodeGraphemesAddon());
      } catch (err) {
        console.warn('[terminal] grapheme clustering unavailable', err);
      }
      // Swallow synchronized-output mode 2026 at the parser so a continuously
      // redrawing TUI can never get xterm stuck buffering paints (blank until a
      // resize). Returning true stops the built-in handler for 2026 only; every
      // other private mode (1049 alt-screen, 25 cursor, 2004 paste, 2027
      // graphemes) returns false and is handled as usual.
      // Our own hold (lib/reprintHold) passes: it always ends.
      const isSyncMode = isProgramSync;
      term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => isSyncMode(params));
      term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => isSyncMode(params));
      // Answer DECRQM (CSI [?] Ps $ p) ourselves and stop xterm's own handler.
      // opencode's opentui probes mode 2026 (synchronized output) at startup
      // with DECRQM; xterm 6.0's requestMode() crashes in our production
      // bundle (a minifier defect leaves the DecRequestModeReportStatus enum's
      // backing variable undeclared → "ReferenceError: r is not defined"), and
      // that uncaught throw aborts the parser mid-write, so the rest of
      // opencode's startup burst never parses and the pane stays blank until a
      // remount. Returning true here means xterm's broken requestMode never
      // runs. Reply per DECRPM: 0=not recognized, 2=reset (supported, off).
      // 2026 is the mode opentui gates its renderer on — report it supported;
      // everything else is "not recognized", a safe answer no TUI treats as
      // fatal. The reply goes back down the pty the terminal writes to.
      const answerDecrqm = (params: (number | number[])[], ansi: boolean) => {
        const raw = params[0];
        const mode = Array.isArray(raw) ? raw[0] : raw;
        const value = mode === 2026 ? 2 : 0;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'data', data: `\x1b[${ansi ? '' : '?'}${mode};${value}$y` }));
        }
        return true;
      };
      term.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, (p) => answerDecrqm(p, true));
      term.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, (p) => answerDecrqm(p, false));
      // Ctrl+Shift+C copies the selection (plain Ctrl+C stays SIGINT).
      term.attachCustomKeyEventHandler((e) => {
        // ⌘F (Ctrl+F off a Mac): this terminal's find bar. The key never
        // reaches the pty, and stops here so no other ⌘F handler sees it.
        if (searchKey(e, isMac())) {
          e.preventDefault();
          e.stopPropagation();
          openSearchRef.current();
          return false;
        }
        // ⌘⇧F (Ctrl+Shift+F off a Mac) is the worktree's file search: the hub
        // takes it at the window; it never reaches the pty (Ctrl+Shift+F would send ^F).
        if (filesSearchKey(e, isMac())) return false;
        // Likewise ⌘P (Ctrl+P off a Mac, as in VS Code's terminal): go to a file.
        // Off a Mac that costs the shell's ^P; ↑ still walks history.
        if (filePickerKey(e, isMac())) return false;
        if (
          e.type === 'keydown' && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey &&
          e.key.toLowerCase() === 'c' && term.hasSelection()
        ) {
          void navigator.clipboard.writeText(term.getSelection());
          e.preventDefault();
          return false;
        }
        return true;
      });
      // Copy-on-select, the Linux terminal convention (Linux only).
      if (window.strado?.platform === 'linux') {
        term.onSelectionChange(() => {
          const sel = term.getSelection();
          if (sel) void navigator.clipboard.writeText(sel).catch(() => {});
        });
      }
      term.open(container);
      // GPU renderer. xterm's default DOM renderer rebuilds row elements on
      // every repaint, so a TUI redrawing its status line (Claude, opencode)
      // keeps the window in style recalc + layout. Must load after open().
      // No WebGL (or a lost context: Chromium caps live contexts per page and
      // evicts the oldest once many panes are mounted) falls back to the DOM
      // renderer by disposing the addon.
      // A frame later: the WebGL context and its shaders are the costliest part
      // of a new terminal, and the frame that shows the pane shouldn't pay for them.
      const built = term;
      webglFrame = requestAnimationFrame(() => {
        webglFrame = 0;
        if (disposed || built !== term) return;
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => webgl.dispose());
          term.loadAddon(webgl);
        } catch (err) {
          console.warn('[terminal] webgl renderer unavailable, using DOM renderer', err);
        }
      });
      // Reads `ws` at keystroke time, so input forwarding follows reconnects.
      dataSub = term.onData((data) => {
        if (parked && !(ws && ws.readyState === WebSocket.OPEN)) {
          // The key that wakes it is consumed: typed into a Claude that is
          // still loading, it would land somewhere unexpected.
          parked = false;
          resumeNext = true;
          term.write('\r\n\x1b[2m[resuming…]\x1b[0m\r\n');
          connect();
          return;
        }
        if (data.includes('\r')) outputRef.current?.entered();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'data', data }));
        }
      });
    };

    buildTerm();
    // A held size (holdForRedraw) lands with the output that follows it.
    let tookHeld = false;
    const output = reprintHold(term, () => { if (takeHeld()) tookHeld = true; });
    outputRef.current = output;
    if (container.clientWidth > 0 && container.clientHeight > 0) fit.fit();
    // no lone blinking cursor while the pty starts; settled() shows it again
    term.write('\x1b[?25l');

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const remote = tab.remote ?? null;
    // Every pty mode is multi-session; the server defaults a missing session
    // to '1', so sending it is compatible with old servers too.
    const session = `&session=${encodeURIComponent(tab.id)}`;
    // Fitted dims ride the URL so a NEW pty spawns at the right size (resize
    // messages during the server's connection setup are lost); rebuilt per
    // attempt so a reconnect after a resize sizes correctly.
    const buildUrl = (ticket: string | null) => {
      const target = remote ? { wsId: remote.wsId, path: remote.path } : { wsId, path: tab.path };
      const query =
        `ws=${encodeURIComponent(target.wsId)}&path=${encodeURIComponent(target.path)}` +
        `&mode=${tab.mode}${session}&cols=${term.cols}&rows=${term.rows}` +
        (resumeNext ? '&resume=1' : '');
      // A run tab: a run command's own pty (header Run). Its socket only
      // attaches, never spawns, and takes no mode or session (`run` names a non-default command).
      const runId = !remote && tab.mode === 'shell' ? runIdOfTab(tab.id) : null;
      if (runId !== null) {
        return `${proto}://${location.host}/ws/run?ws=${encodeURIComponent(wsId)}&path=${encodeURIComponent(tab.path)}&cols=${term.cols}&rows=${term.rows}` +
          (runId ? `&run=${encodeURIComponent(runId)}` : '');
      }
      return remote
        ? `${remote.wsBase}/ws/terminal?${query}&ticket=${encodeURIComponent(ticket ?? '')}`
        : `${proto}://${location.host}/ws/terminal?${query}`;
    };

    const ensureTicket = async (): Promise<string> => {
      // Re-mint a minute early: a socket that opens and is then rejected costs
      // a whole backoff cycle.
      if (ticket && ticket.expiresAt - Date.now() > 60_000) return ticket.value;
      const minted = await api.runners.socketTicket(remote!.runnerId);
      ticket = { value: minted.ticket, expiresAt: Date.parse(minted.expiresAt) };
      return minted.ticket;
    };

    // Zero-size guard: while an embed tab (Browser/KB/Files) is active the
    // split stays mounted but display:none — fitting against a 0×0 box would
    // resize the user's live pty down to minimum dimensions.
    const fitIfVisible = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return false;
      dropHeld();
      const before = `${term.cols}x${term.rows}`;
      fit.fit();
      if (`${term.cols}x${term.rows}` !== before) paintNow();
      return true;
    };
    // A real resize clears the renderer's drawing buffer at once, but xterm
    // repaints only on its next frame: one blank frame that reads as a
    // flicker. Paint now (Tabby does the same; private API, so guarded).
    const paintNow = () => {
      try {
        (term as unknown as { _core?: { _renderService?: { _renderRows?: (a: number, b: number) => void } } })
          ._core?._renderService?._renderRows?.(0, term.rows - 1);
      } catch { /* the next frame paints it */ }
    };

    const sendResize = () => {
      if (ws && ws.readyState === WebSocket.OPEN) sendSize(ws, term);
    };

    // An agent (Claude, Codex, pi, opencode, Antigravity) draws its UI in place, so the
    // instant the width changes xterm re-wraps the old frame and its boxes
    // look shredded until the agent redraws. On a layout jump the pane
    // instead tells the pty the new size at once but keeps showing the old
    // frame (clipped or padded), and takes the size the moment the agent's
    // redraw arrives, painting both together, or after HOLD_MS if it is
    // quiet. A shell re-wraps right away: that reflow is what you want there.
    let held: { cols: number; rows: number } | null = null;
    let heldTimer: ReturnType<typeof setTimeout> | undefined;
    const dropHeld = () => {
      if (heldTimer) { clearTimeout(heldTimer); heldTimer = undefined; }
      held = null;
    };
    const takeHeld = (): boolean => {
      if (!held) return false;
      const { cols, rows } = held;
      dropHeld();
      if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
      return true;
    };
    const holdForRedraw = (): boolean => {
      if (tab.mode === 'shell' || !ws || ws.readyState !== WebSocket.OPEN) return false;
      if (container.clientWidth === 0 || container.clientHeight === 0) return false;
      const dims = fit.proposeDimensions();
      if (!dims || !(dims.cols > 0 && dims.rows > 0)) return false;
      if (dims.cols === term.cols && dims.rows === term.rows) { dropHeld(); return true; }
      held = { cols: dims.cols, rows: dims.rows };
      sendSize(ws, term, dims.cols, dims.rows);
      if (heldTimer) clearTimeout(heldTimer);
      heldTimer = setTimeout(() => { if (!output.holding() && takeHeld()) paintNow(); }, HOLD_MS);
      return true;
    };

    // Unexpected drop (server restart, network blip): retry with capped
    // exponential backoff, indefinitely while this pane stays mounted.
    const retryLater = () => {
      attempts += 1;
      if (attempts === 1) {
        // Naming the machine matters: a bare "[disconnected]" on a remote tab
        // reads as "my agent died", when the session is sitting safely on the
        // runner waiting to be reattached.
        term.write(
          remote
            ? `\r\n[${remote.runnerId} unreachable — reconnecting… the session is still running there]\r\n`
            : '\r\n[disconnected — reconnecting…]\r\n',
        );
      }
      const delay = Math.min(1000 * 2 ** (attempts - 1), 10000);
      reconnectTimer = window.setTimeout(() => { if (!disposed) connect(); }, delay);
    };

    const connect = () => {
      if (!remote) {
        open(null);
        return;
      }
      void (async () => {
        let value: string;
        try {
          value = await ensureTicket();
        } catch (err) {
          if (disposed) return;
          // Offline (a laptop that just woke): the drop's own retry covers it.
          const code = (err as { code?: string }).code;
          if (!code || code === 'CLOUD_UNREACHABLE' || code === 'TIMEOUT') { settled(); retryLater(); return; }
          // Refused: no credential means no socket. That is not a transport
          // blip, so say it plainly instead of spinning in the reconnect loop.
          term.write(`\r\n[cannot get access to ${remote.runnerId}: ${(err as Error).message}]\r\n`);
          settled();
          return;
        }
        if (disposed) return;
        open(value);
      })();
    };

    const open = (ticketValue: string | null) => {
      ws = new WebSocket(buildUrl(ticketValue));
      wsRef.current = ws;
      // The first server message means connection setup finished and resize
      // messages are safe — anything sent earlier (even in onopen) can be
      // dropped while the server handler is still wiring up. Re-announce the
      // fitted size then, covering reattach to a pty another client resized.
      let announced = false;
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string' && ev.data.includes(PARK_BANNER)) {
          parked = true;
          term.write(ev.data.replace(`${PARK_BANNER} `, ''));
          settled();
          return;
        }
        if (typeof ev.data === 'string') {
          // A held size lands with the output that follows it (the agent's
          // redraw), and both paint in this task: no shredded frame between. An
          // agent that reprints its chat gets it when the reprint is written.
          const after = held ? () => { if (tookHeld) { tookHeld = false; paintNow(); } } : undefined;
          // opencode/opentui only: rewrite its OSC 66 cell-measurement probe
          // into plain text so the cursor advances and it reads a real cell
          // width, and answer the capability probes it blocks on. Other modes
          // pass through untouched (2026 is swallowed at the parser for all).
          if (tab.mode === 'opencode') {
            output.write(renderSizedText(ev.data), after);
            answerCapabilityProbes(ev.data, ws);
          } else if (tab.mode === 'claude' && terminalUsesLightTheme()) {
            output.write(renderClaudeLight(ev.data), after);
          } else {
            output.write(ev.data, after);
          }
          // Server prints exactly this right before closing on pty exit; it's
          // our signal that the close is a real end, not a transport drop.
          // A run tab's command exiting is not the end: the same pty goes on as a shell.
          if (!runTab && ev.data.includes('[process exited')) processExited = true;
          if (ev.data) settled(); // first real output: pty is up
        }
        if (!announced) {
          announced = true;
          // A size sent during setup may have been dropped: send it again even if unchanged.
          sentSizeRef.current = null;
          if (fitIfVisible()) sendResize();
        }
      };
      ws.onopen = () => {
        // A fresh socket hasn't been told any size yet.
        sentSizeRef.current = null;
        resumeNext = false;
        if (attempts > 0) { term.write('\r\n[reconnected]\r\n'); attempts = 0; }
        authFailures = 0;
        if (fitIfVisible()) sendResize();
        // Never steal focus into a background pane of a split.
        if (focusedRef.current && !barHoldsKeyboard()) term.focus();
      };
      ws.onclose = (ev) => {
        output.flush();
        settled();
        if (disposed) return;
        if (processExited) { term.write('\r\n[disconnected]\r\n'); return; }
        if (parked) return;
        // 4404: the run socket has nothing to show (nothing ran here). Final.
        if (ev?.code === 4404) { term.write('\r\n[nothing has run here yet — press Run]\r\n'); return; }
        // 1008 from the relay means the ticket was rejected — a credential
        // problem, which backing off cannot fix. Re-mint once; a second refusal
        // is real (revoked runner, clock skew) and looping would only hammer
        // the API. 1011 means the runner is away, which IS worth retrying.
        if (remote && ev.code === 1008) {
          ticket = null;
          authFailures += 1;
          if (authFailures > 1) {
            term.write(`\r\n[not authorized for ${remote.runnerId} — close and reopen this tab]\r\n`);
            return;
          }
          connect();
          return;
        }
        retryLater();
      };
      // A ws error is always followed by a close, which drives reconnect —
      // just clear the connecting overlay here.
      ws.onerror = () => { settled(); };
    };

    connect();

    const refit = () => { if (fitIfVisible()) sendResize(); };
    // Any other resize (dragging the window's edge or a split divider) fits on
    // screen every frame but tells the pty once the drag pauses or the pointer
    // lets go: the program redraws once at the size you stopped on (t3code's
    // and VS Code's model).
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const flushResize = () => {
      if (!resizeTimer) return;
      clearTimeout(resizeTimer);
      resizeTimer = undefined;
      sendResize();
    };
    const onResizeFrame = () => {
      if (!fitIfVisible()) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(flushResize, PTY_RESIZE_SETTLE_MS);
    };
    window.addEventListener('pointerup', flushResize);
    // The observer runs after layout and before paint, so a fit here lands in
    // the same frame as the layout change. A layout jump (the sidebar
    // toggling) tells the pty at once: one SIGWINCH, the agent redraws now.
    // During a declared layout animation the terminal holds its size and
    // fits once when it settles, instead of once per frame.
    const ro = new ResizeObserver(() => {
      if (isLayoutMoving()) return;
      if (isLayoutJump()) {
        if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = undefined; }
        if (!holdForRedraw()) refit();
      }
      else onResizeFrame();
    });
    ro.observe(container);
    const offSettled = onLayoutSettled(refit);
    // rAF and fonts.ready are the "layout settled" signals: re-fit and push the
    // size once the font has loaded and the box has its final dimensions, so a
    // pty that spawned against an early measurement gets corrected.
    const raf = requestAnimationFrame(() => {
      if (fitIfVisible()) sendResize();
    });
    document.fonts?.ready.then(() => {
      if (disposed) return;
      if (fitIfVisible()) sendResize();
    });

    return () => {
      disposed = true;
      settled();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      cancelAnimationFrame(raf);
      if (webglFrame) cancelAnimationFrame(webglFrame);
      ro.disconnect();
      offSettled();
      if (resizeTimer) clearTimeout(resizeTimer);
      dropHeld();
      output.dispose();
      window.removeEventListener('pointerup', flushResize);
      dataSub?.dispose();
      if (ws) {
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
      wsRef.current = null;
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId, tab.path, tab.mode, tab.id, tab.remote?.runnerId, tab.remote?.path]);

  // xterm paints into its own canvas, so CSS variables cannot recolor or
  // remeasure it. Keep mounted panes in sync without reconnecting their PTYs
  // or losing terminal history.
  useEffect(() => {
    const updateAppearance = () => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = activeTerminalTheme();
      term.options.fontFamily = activeTerminalFont();
      requestAnimationFrame(() => {
        fitRef.current?.fit();
        if (wsRef.current?.readyState === WebSocket.OPEN) sendSize(wsRef.current, term);
      });
    };
    window.addEventListener(APPEARANCE_CHANGE_EVENT, updateAppearance);
    return () => window.removeEventListener(APPEARANCE_CHANGE_EVENT, updateAppearance);
  }, []);

  // Becoming the focused pane moves keyboard focus into this terminal.
  useEffect(() => {
    if (focused && !barHoldsKeyboard()) termRef.current?.focus();
  }, [focused]);

  // A cached terminal may become visible at a different size from the pane it
  // last occupied. Refit after layout has painted without reconnecting its PTY.
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      const container = containerRef.current;
      const term = termRef.current;
      if (!container || !term || container.clientWidth === 0 || container.clientHeight === 0) return;
      fitRef.current?.fit();
      if (wsRef.current?.readyState === WebSocket.OPEN) sendSize(wsRef.current, term);
      if (focused && !barHoldsKeyboard()) term.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, focused]);

  return (
    <div
      data-testid={visible ? 'pane-leaf' : undefined}
      // pane-enter: a new terminal fades in rather than popping.
      className="pane-enter relative h-full w-full min-h-0 min-w-0 bg-pane-card"
      onPointerDownCapture={onFocus}
      // Drop-to-attach uploads into the LOCAL worktree and types that path, so
      // on a remote pane it would hand the agent a path its machine cannot see.
      // Better to not offer it than to offer a broken version.
      onDragOver={(e) => { if (tab.remote) return; e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
      onDrop={(e) => {
        if (tab.remote) return;
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files);
        void attachDroppedImages(files, {
          upload: (name, dataBase64) => api.worktrees.upload(wsId, tab.path, { name, dataBase64 }),
          sendPath: (p) => wsRef.current?.send(JSON.stringify({ type: 'data', data: p + ' ' })),
        });
      }}
    >
      <div className="h-full w-full p-2">
        {/* padding lives on the wrapper: FitAddon measures the parent's
            border-box height, so padding on the xterm container itself
            over-counts rows and clips the bottom line */}
        {/* Clips a terminal held at its size while the layout animates. */}
        <div ref={containerRef} className="h-full w-full overflow-hidden" />
      </div>
      {connecting && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-4">
          <span className="animate-pulse text-zinc-400">
            {connecting === 'claude' ? <ClaudeIcon size={36} />
            : connecting === 'codex' ? <CodexIcon size={36} />
            : connecting === 'opencode' ? <OpencodeIcon size={36} />
            : connecting === 'pi' ? <PiIcon size={36} />
            : connecting === 'antigravity' ? <AntigravityIcon size={36} />
            : <ShellIcon size={36} />}
          </span>
          <span className="text-sm text-zinc-500">
            {connecting === 'claude' ? 'Starting Claude…'
            : connecting === 'codex' ? 'Starting Codex…'
            : connecting === 'opencode' ? 'Starting OpenCode…'
            : connecting === 'pi' ? 'Starting Pi…'
            : connecting === 'antigravity' ? 'Starting Antigravity…'
            : 'Starting shell…'}
          </span>
        </div>
      )}
      {searchOpen && (
        <TerminalSearchBar
          port={searchPort}
          focusSignal={searchFocus}
          onClose={() => { setSearchOpen(false); termRef.current?.focus(); }}
        />
      )}
      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded border-2 border-dashed border-sky-500 bg-sky-950/40 text-sm text-sky-200">
          Drop image to attach
        </div>
      )}
    </div>
  );
}
