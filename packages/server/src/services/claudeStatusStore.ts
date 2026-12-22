import type { EventBus } from '../events/bus.js';

export type ClaudeStatus = 'idle' | 'working' | 'waiting';

export type ClaudeStatusStore = {
  /** sessionId defaults to '1' — the only session pre-multi-Claude */
  set(path: string, status: ClaudeStatus, sessionId?: string, opts?: { finished?: boolean }): void;
  /** worktree-level aggregate: any working → working, else any waiting → waiting */
  get(path: string): ClaudeStatus | undefined;
  /** reset one session (sessionId given) or every session of the path */
  clear(path: string, sessionId?: string): void;
  /** drop one session entirely — a Shell-hosted agent that has exited */
  remove(path: string, sessionId: string): void;
  /** per-session statuses, for the worktrees listing */
  sessions(path: string): Record<string, ClaudeStatus>;
  /** True while a namespaced Shell launcher has an agent process open. */
  active(path: string, sessionId: string): boolean;
  /** When this session's last turn ended (ms epoch), or null when none has here. */
  finishedAt(path: string, sessionId: string): number | null;
  /** Every known session, to save across a restart. */
  entries(): { path: string; session: string; status: ClaudeStatus; finishedAt: number | null }[];
  /** Put a saved session back (status null: only when it finished). */
  restore(path: string, sessionId: string, status: ClaudeStatus | null, finishedAt: number | null): void;
  /** Its status is still the restored one: nothing has reported since. */
  isRestored(path: string, sessionId: string): boolean;
  /** `working` sessions whose tab printed nothing for `quietMs` are at their
   * prompt (Esc, a slash command: no hook says so) → idle, not "finished".
   * `quiet`: ms since that session's tab last printed. */
  settleStale(quietMs: number, quiet: (path: string, sessionId: string) => number): void;
  /** Idle only because it went quiet, not because it said so. */
  settled(path: string, sessionId: string): boolean;
  /** Settled ones that turn out to be busy (an approval was answered: no hook says so) → working. */
  unsettle(busy: (path: string, sessionId: string) => boolean): void;
};

// One store per agent kind; `field` names the property carried on
// worktree.updated events ('claudeStatus', 'codexStatus', 'opencodeStatus', or
// 'piStatus').
// Each event also carries `${field}ById` — the per-session map — so the
// renderer can show a chip per tab while the sidebar keeps the aggregate.
export function createAgentStatusStore(
  bus: EventBus,
  field: 'claudeStatus' | 'codexStatus' | 'opencodeStatus' | 'piStatus',
  now: () => number = Date.now,
): ClaudeStatusStore {
  const map = new Map<string, Map<string, ClaudeStatus>>();
  const finished = new Map<string, number>(); // path\0session → when its last turn ended
  const workingSince = new Map<string, number>();
  const restored = new Set<string>();
  const settled = new Set<string>();
  const k = (path: string, sessionId: string) => `${path}\0${sessionId}`;

  function aggregate(sessions: Map<string, ClaudeStatus> | undefined): ClaudeStatus {
    if (!sessions) return 'idle';
    let waiting = false;
    for (const s of sessions.values()) {
      if (s === 'working') return 'working';
      if (s === 'waiting') waiting = true;
    }
    return waiting ? 'waiting' : 'idle';
  }

  function emit(path: string) {
    const sessions = map.get(path);
    bus.emit('worktrees', {
      type: 'worktree.updated',
      data: {
        path,
        [field]: aggregate(sessions),
        [`${field}ById`]: Object.fromEntries(sessions ?? []),
      },
    });
  }

  return {
    set(path, status, sessionId = '1', opts = {}) {
      const sessions = map.get(path) ?? new Map<string, ClaudeStatus>();
      const before = sessions.get(sessionId);
      restored.delete(k(path, sessionId));
      settled.delete(k(path, sessionId));
      if (status === 'idle' && (opts.finished ?? (before === 'working' || before === 'waiting'))) finished.set(k(path, sessionId), now());
      if (status === 'working') workingSince.set(k(path, sessionId), now()); else workingSince.delete(k(path, sessionId));
      sessions.set(sessionId, status);
      map.set(path, sessions);
      emit(path);
    },
    get(path) {
      const sessions = map.get(path);
      return sessions ? aggregate(sessions) : undefined;
    },
    sessions(path) {
      return Object.fromEntries(map.get(path) ?? []);
    },
    // Presence, not busyness: the launcher registers the session when it
    // starts the agent and removes it when the agent exits, so an idle Claude
    // between turns is still very much open in that Shell tab.
    active(path, sessionId) {
      return map.get(path)?.has(sessionId) ?? false;
    },
    finishedAt(path, sessionId) {
      return finished.get(k(path, sessionId)) ?? null;
    },
    entries() {
      return [...map].flatMap(([path, sessions]) => [...sessions].map(([session, status]) => ({
        // A guess is not worth saving: it is worked out again after a restart.
        path, session, status: settled.has(k(path, session)) ? 'working' as const : status, finishedAt: finished.get(k(path, session)) ?? null,
      })));
    },
    restore(path, sessionId, status, at) {
      if (at !== null) finished.set(k(path, sessionId), at);
      if (status === null) return;
      const sessions = map.get(path) ?? new Map<string, ClaudeStatus>();
      sessions.set(sessionId, status);
      map.set(path, sessions);
      if (status === 'working') workingSince.set(k(path, sessionId), now());
      restored.add(k(path, sessionId));
    },
    isRestored(path, sessionId) {
      return restored.has(k(path, sessionId));
    },
    settleStale(quietMs, quiet) {
      for (const [path, sessions] of map) {
        let changed = false;
        for (const [id, st] of sessions) {
          if (st !== 'working' || now() - (workingSince.get(k(path, id)) ?? 0) < quietMs || quiet(path, id) < quietMs) continue;
          sessions.set(id, 'idle');
          workingSince.delete(k(path, id));
          settled.add(k(path, id));
          changed = true;
        }
        if (changed) emit(path);
      }
    },
    settled(path, sessionId) {
      return settled.has(k(path, sessionId));
    },
    unsettle(busy) {
      for (const [path, sessions] of map) {
        let changed = false;
        for (const id of sessions.keys()) {
          if (!settled.has(k(path, id)) || !busy(path, id)) continue;
          settled.delete(k(path, id));
          sessions.set(id, 'working');
          workingSince.set(k(path, id), now());
          changed = true;
        }
        if (changed) emit(path);
      }
    },
    remove(path, sessionId) {
      finished.delete(k(path, sessionId));
      workingSince.delete(k(path, sessionId));
      restored.delete(k(path, sessionId));
      settled.delete(k(path, sessionId));
      const sessions = map.get(path);
      if (!sessions?.delete(sessionId)) return;
      emit(path);
    },
    clear(path, sessionId) {
      const sessions = map.get(path) ?? new Map<string, ClaudeStatus>();
      if (sessionId === undefined) {
        for (const id of sessions.keys()) { sessions.set(id, 'idle'); settled.delete(k(path, id)); }
        if (sessions.size === 0) sessions.set('1', 'idle');
      } else {
        sessions.set(sessionId, 'idle');
        settled.delete(k(path, sessionId));
      }
      map.set(path, sessions);
      emit(path);
    },
  };
}

export function createClaudeStatusStore(bus: EventBus): ClaudeStatusStore {
  return createAgentStatusStore(bus, 'claudeStatus');
}
