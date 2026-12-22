import type { UiClients } from './uiClients.js';

// Server → window actions: one registry action (services/actions.ts) with its
// model-style args, run IN a Strado window by the same name-resolving executor
// as the ⌘K box (layout, tabs and Browser tabs are window state). This is the
// path a future server-side caller (e.g. an agent driving Strado over MCP)
// uses; the window refuses any step whose resolved worktree is outside `scope`.

/** The ui command op the window runs through its action executor. */
export const JARVIS_UI_OP = 'jarvis.action';

export type CardKind = 'claude' | 'codex' | 'opencode' | 'pi' | 'antigravity' | 'shell' | 'run' | 'browser';
/** A tab an action opened or acted on. `tab` is its session name ("claude-1");
 * `worktree` the display name; `worktreePath` the absolute path. */
export type TabCardRef = { kind: CardKind; worktree: string; worktreePath?: string; tab: string; label?: string; url?: string };

export type JarvisUiActionArgs = {
  action: string;
  args: Record<string, unknown>;
  /** Worktree paths the action may touch. The window refuses any step whose
   * resolved worktree is outside them. */
  scope: string[];
  /** The Focus the window acts in, not necessarily the one it shows. */
  focusId: string;
  /** An exact tab to act on (its tab arg is set to target.tab). */
  target?: TabCardRef;
};
/** The window's ack `result` for JARVIS_UI_OP. */
export type JarvisUiActionResult = {
  ok: boolean;
  text: string;
  card?: TabCardRef;
  /** agent.ask only: the intercom message id of the question. */
  askId?: string;
};

export type WindowActionCall = { ws: string; focusId: string; action: string; args: Record<string, unknown>; scope: string[];
  /** That window only (its ui-stream clientId); else the one app control picks. */
  windowId?: string | null; target?: TabCardRef };
export type WindowActionExecutor = (call: WindowActionCall) => Promise<JarvisUiActionResult>;

/** A window needs this long to open an agent and type its first prompt. */
export const WINDOW_ACTION_TIMEOUT_MS = 60_000;
const TEXT_MAX = 4000;

const WINDOW_REASONS: Record<string, string> = {
  no_window: 'No Strado window is open',
  window_closed: 'The Strado window that sent this has closed',
  timeout: 'The Strado window did not finish in time',
};
const CARD_KINDS = new Set(['claude', 'codex', 'opencode', 'pi', 'antigravity', 'shell', 'run', 'browser']);

/** The window's ack, kept to its declared shape: an odd field is dropped, not trusted. */
export function resultOf(raw: unknown): JarvisUiActionResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ok !== 'boolean' || typeof r.text !== 'string') return null;
  const c = r.card as Record<string, unknown> | undefined;
  const str = (v: unknown, max = 300) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
  const card: TabCardRef | null = c && typeof c === 'object' && typeof c.kind === 'string' && CARD_KINDS.has(c.kind) && str(c.worktree) && str(c.tab)
    ? {
        kind: c.kind as TabCardRef['kind'], worktree: str(c.worktree)!, tab: str(c.tab)!,
        ...(str(c.label) ? { label: str(c.label)! } : {}), ...(str(c.url, 2048) ? { url: str(c.url, 2048)! } : {}),
        ...(str(c.worktreePath, 4096)?.startsWith('/') ? { worktreePath: str(c.worktreePath, 4096)! } : {}),
      }
    : null;
  const askId = str(r.askId, 100);
  return { ok: r.ok, text: r.text.slice(0, TEXT_MAX), ...(card ? { card } : {}), ...(askId ? { askId } : {}) };
}

/** Runs an action in a window and returns what the window reported. */
export function createWindowActionExecutor(deps: { uiClients: UiClients; timeoutMs?: number }): WindowActionExecutor {
  return async (call) => {
    const ui: JarvisUiActionArgs = { action: call.action, args: call.args, scope: call.scope, focusId: call.focusId, ...(call.target ? { target: call.target } : {}) };
    const r = await deps.uiClients.dispatch(call.ws, JARVIS_UI_OP, ui, null, null, {
      ...(call.windowId ? { clientId: call.windowId } : {}),
      timeoutMs: deps.timeoutMs ?? WINDOW_ACTION_TIMEOUT_MS,
    });
    if (!r.applied) return { ok: false, text: WINDOW_REASONS[r.reason ?? ''] ?? 'The Strado window could not do it' };
    return resultOf(r.result) ?? { ok: false, text: 'The Strado window could not do it' };
  };
}
