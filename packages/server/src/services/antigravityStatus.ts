import type { ClaudeStatusStore } from './claudeStatusStore.js';
import { isRunKey, parseSessionKey } from './terminalManager.js';

// Antigravity says what it is doing in its own output: OSC 7501 (program
// status), `ESC ] 7501 ; state=…:kind=…:app=antigravity ST`. It is printed by
// the process in the tab, so it is right with a shared server and in a
// container too, and it covers what hooks don't: Esc, a permission question, an
// error. Spec: https://superlogical.com/rex/docs/build/program-status

const START = '\x1b]7501;';
const MAX = 4096; // the spec's limit for one report
/** Reports closer together than this count as one, the last: agy flashes
 * "sign in required" at every start, and after a server restart the daemon
 * replays the tab's output, old reports included. */
export const REPORT_SETTLE_MS = 200;

export type ProgramState = 'idle' | 'working' | 'blocked' | 'done' | 'error';
const STATES = new Set<string>(['idle', 'working', 'blocked', 'done', 'error']);

/** Antigravity's last report in a tab's output, which arrives in pieces: `rest` goes in front of the next piece. */
export function readReport(text: string): { state: ProgramState | null; rest: string } {
  let state: ProgramState | null = null;
  let end = 0;
  // eslint-disable-next-line no-control-regex
  for (const m of text.matchAll(/\x1b\]7501;([^\x07\x1b]*)(?:\x07|\x1b\\)/g)) {
    end = m.index + m[0].length;
    const pairs = new Map(m[1]!.split(':').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const; }));
    if (pairs.get('app') !== 'antigravity' || pairs.has('id')) continue; // another program's, or only a part of its work
    const s = pairs.get('state');
    if (s && STATES.has(s)) state = s as ProgramState;
  }
  const open = text.lastIndexOf(START);
  if (open >= end && open !== -1) return { state, rest: text.length - open <= MAX ? text.slice(open) : '' };
  for (let n = Math.min(START.length - 1, text.length - end); n > 0; n--) if (START.startsWith(text.slice(-n))) return { state, rest: text.slice(-n) };
  return { state, rest: '' };
}

export type AntigravityReports = { output(key: string, text: string): void; forget(key: string): void };

export function createAntigravityReports(deps: {
  store: ClaudeStatusStore;
  /** A turn began or ended in this tab, or it is at its prompt for the first time. */
  onTurn: (key: string, now: 'started' | 'ended' | 'ready') => void;
}): AntigravityReports {
  const rests = new Map<string, string>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();

  const apply = (key: string, state: ProgramState): void => {
    pending.delete(key);
    const { store } = deps;
    const { path, mode, id: tab } = parseSessionKey(key);
    const id = mode === 'shell' ? `shell:${tab}` : tab;
    // In a Shell only while our launcher has it open: it also says when it closes.
    if (mode === 'shell' && !store.active(path, id)) return;
    const before = store.sessions(path)[id];
    const next = state === 'working' ? 'working' : state === 'blocked' ? 'waiting' : 'idle';
    if (next === before && !store.isRestored(path, id)) return;
    // `done` stays until the person types, and is said again when agy names the
    // chat: only the step out of a turn is a finish. Esc reports `idle`.
    const finished = (state === 'done' || state === 'error') && (before === 'working' || before === 'waiting');
    store.set(path, next, id, { finished });
    if (next === 'working' && before !== 'waiting') deps.onTurn(key, 'started');
    else if (finished) deps.onTurn(key, 'ended');
    else if (next === 'idle' && before === undefined) deps.onTurn(key, 'ready');
  };

  return {
    output(key, text) {
      // agy typed into a Run terminal has no tab to report for.
      if (isRunKey(key)) return;
      const had = rests.get(key);
      if (had === undefined && !text.includes('\x1b')) return;
      const { state, rest } = readReport((had ?? '') + text);
      if (rest) rests.set(key, rest); else rests.delete(key);
      if (!state) return;
      clearTimeout(pending.get(key));
      const timer = setTimeout(() => apply(key, state), REPORT_SETTLE_MS);
      timer.unref?.();
      pending.set(key, timer);
    },
    forget(key) {
      clearTimeout(pending.get(key));
      pending.delete(key);
      rests.delete(key);
    },
  };
}
