// Agent tabs the user has explicitly closed, persisted
// per worktree. Agent tabs are normally driven by server-side session detection
// and the hub's launch `mode`, so without this a closed tab would reappear on
// reload (mode defaults back to 'claude') or via a stale session snapshot.
// Cleared when the user opens that agent again.
import { byAgent, type AgentMode } from './agentTabStatus';

export type AgentPaths = Record<AgentMode, Set<string>>;

const KEY = 'strado:closed-agents';

export function readClosedAgents(): AgentPaths {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<AgentMode, string[]>>;
    return byAgent((m) => new Set(raw[m] ?? []));
  } catch {
    return byAgent(() => new Set());
  }
}

export function rememberClosedAgent(mode: AgentMode, path: string, closed: boolean): void {
  const all = readClosedAgents();
  if (closed) all[mode].add(path);
  else all[mode].delete(path);
  localStorage.setItem(KEY, JSON.stringify(byAgent((m) => [...all[m]])));
}
