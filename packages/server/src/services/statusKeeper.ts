import fs from 'node:fs';
import path from 'node:path';
import type { EventBus } from '../events/bus.js';
import type { ClaudeStatus, ClaudeStatusStore } from './claudeStatusStore.js';
import { WORKING_STALE_OUTPUT_MS } from './intercomSchema.js';
import { AGENT_MODES, parseSessionKey, type AgentMode } from './terminalManager.js';
import { stripAnsi } from './terminalText.js';

// Agents outlive the server (strado-ptyd keeps their tabs), but their status
// came only from hooks, held in memory: after an update every agent read as
// "starting" until its next turn, and messages to an idle one just waited.
// This saves the statuses and puts them back for the tabs still running.
//
// A Claude is the careful case. "Idle" lets the intercom type into its tab and
// press Enter, and that Enter would answer a permission question that came up
// while the server was down. So after a restart a Claude is idle only when its
// own screen shows an empty prompt, never because the file says so.

type Saved = { mode: AgentMode; path: string; session: string; status: ClaudeStatus; finishedAt: number | null };
const SAVE_DELAY_MS = 500;

/** Claude's input box, empty, at the bottom of the screen, with no turn
 * running. Its grey suggestion is dim text, not something the person typed. */
export function claudeAtEmptyPrompt(snapshot: string): boolean {
  const lines = stripAnsi(snapshot.slice(-16_384).replace(/\x1b\[(?:0;)?2m[^\r\n\x1b]*/g, ''))
    .split('\n').map((l) => l.trimEnd()).filter((l) => l.length > 0).slice(-8);
  const rule = (l: string | undefined) => l !== undefined && l.startsWith('───');
  const at = lines.map((l) => l.startsWith('❯')).lastIndexOf(true);
  return at > 0 && lines[at] === '❯' && rule(lines[at - 1]) && rule(lines[at + 1])
    && !lines.some((l) => /esc to interrupt/i.test(l));
}

export type StatusKeeper = {
  /** At boot, once the running tabs are known and before any route answers. */
  restore(): void;
  /** Every few seconds: settles the Claudes whose state the restart left open. */
  tick(): void;
  flush(): void;
};

export function createStatusKeeper(deps: {
  file: string;
  stores: Record<AgentMode, ClaudeStatusStore>;
  bus: EventBus;
  liveKeys: () => string[];
  snapshot: (key: string) => string;
  /** ms since the tab last printed. */
  quiet: (key: string) => number;
  /** A Claude turned out to be free: queued messages can go in. */
  onIdle: (key: string) => void;
  now?: () => number;
  log?: (message: string) => void;
}): StatusKeeper {
  const now = deps.now ?? Date.now;
  const open = new Set<string>(); // Claude tabs still to settle
  let restoredAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = (): void => {
    if (timer) { clearTimeout(timer); timer = null; }
    const statuses: Saved[] = AGENT_MODES.flatMap((mode) => deps.stores[mode].entries().map((e) => ({ mode, ...e })));
    try {
      fs.mkdirSync(path.dirname(deps.file), { recursive: true });
      const tmp = `${deps.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ statuses }), { mode: 0o600 });
      fs.renameSync(tmp, deps.file);
    } catch (err) {
      deps.log?.(`agent statuses not saved: ${(err as Error).message}`);
    }
  };

  const read = (): Saved[] => {
    try {
      const raw = JSON.parse(fs.readFileSync(deps.file, 'utf8')) as { statuses?: Saved[] };
      return (Array.isArray(raw.statuses) ? raw.statuses : []).filter((s) => AGENT_MODES.includes(s?.mode)
        && typeof s.path === 'string' && typeof s.session === 'string' && ['idle', 'working', 'waiting'].includes(s.status));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') deps.log?.(`agent statuses unreadable, starting empty: ${(err as Error).message}`);
      return [];
    }
  };

  return {
    restore() {
      restoredAt = now();
      const tabs = new Set<string>();
      for (const key of deps.liveKeys()) {
        const s = parseSessionKey(key);
        tabs.add(`${s.mode}\0${s.path}\0${s.id}`);
        if (s.mode === 'claude') open.add(key);
      }
      for (const s of read()) {
        const hosted = s.session.startsWith('shell:');
        const tab = hosted ? `shell\0${s.path}\0${s.session.slice('shell:'.length)}` : `${s.mode}\0${s.path}\0${s.session}`;
        if (!tabs.has(tab)) continue;
        const untrusted = s.mode === 'claude' && !hosted && s.status === 'idle';
        // Antigravity's tab may already have said, from the output replayed at boot: newer than the file.
        const said = deps.stores[s.mode].active(s.path, s.session);
        deps.stores[s.mode].restore(s.path, s.session, untrusted || said ? null : s.status, typeof s.finishedAt === 'number' ? s.finishedAt : null);
      }
      deps.bus.on('worktrees', (evt) => {
        const data = evt.data as Record<string, unknown> | undefined;
        if (timer || !data || !Object.keys(data).some((k) => k.endsWith('StatusById'))) return;
        timer = setTimeout(flush, SAVE_DELAY_MS);
        timer.unref?.();
      });
    },
    tick() {
      if (open.size === 0 || now() - restoredAt < WORKING_STALE_OUTPUT_MS) return;
      const running = new Set(deps.liveKeys());
      for (const key of open) {
        const { path: p, id } = parseSessionKey(key);
        const store = deps.stores.claude;
        const status = store.sessions(p)[id];
        // Gone, or one of its own hooks has spoken since: nothing left to work out.
        if (!running.has(key) || (status !== undefined && !store.isRestored(p, id))) { open.delete(key); continue; }
        if (deps.quiet(key) < WORKING_STALE_OUTPUT_MS || !claudeAtEmptyPrompt(deps.snapshot(key))) continue;
        open.delete(key);
        store.set(p, 'idle', id, { finished: status === 'working' });
        deps.onIdle(key);
      }
    },
    flush,
  };
}
