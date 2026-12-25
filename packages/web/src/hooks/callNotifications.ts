import type { StationDto } from '../api';

/** A desktop notification for a call (an agent asking you); a click opens its
 * tab and selects it. */
export type CallNotification = { id: string; agentId: string; path: string; mode: string; sessionId: string; title: string; body: string };

// Pure step for the Dashboard's "new call" notifier: `prev` is the caller's
// last-seen call ids, or null on the first snapshot for a workspace (fresh
// mount, or right after a switch) — that call never fires, it only seeds.
// `seen` is exactly the calls open now, so an answered one drops out.
export function nextSeenCalls(prev: Set<string> | null, stations: StationDto[], repoLabel: (path: string) => string): { seen: Set<string>; fire: CallNotification[] } {
  const seen = new Set<string>();
  const fire: CallNotification[] = [];
  for (const s of stations) {
    for (const c of s.calls) {
      seen.add(c.id);
      if (prev === null || prev.has(c.id)) continue;
      fire.push({ id: c.id, agentId: s.agentId, path: s.worktreePath, mode: s.mode, sessionId: s.sessionId, title: `${repoLabel(s.worktreePath)}: ${s.alias ?? s.name} needs a decision — ${c.title}`, body: c.body });
    }
  }
  return { seen, fire };
}
