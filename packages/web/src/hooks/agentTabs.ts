// Agent tabs the user has explicitly closed, persisted
// per worktree. Agent tabs are normally driven by server-side session detection
// and the hub's launch `mode`, so without this a closed tab would reappear on
// reload (mode defaults back to 'claude') or via a stale session snapshot.
// Cleared when the user opens that agent again. Broadcast so row icons / the
// sessions dock stay in sync.
import { AGENT_MODES, type AgentMode } from './agentTabStatus';

export type AgentPaths = Record<AgentMode, Set<string>>;
const byAgent = (paths: (m: AgentMode) => string[]): AgentPaths => Object.fromEntries(AGENT_MODES.map((m) => [m, new Set(paths(m))])) as AgentPaths;

const KEY = 'strado:closed-agents';
const EVENT = 'strado:closed-agents';

export function readClosedAgents(): AgentPaths {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<AgentMode, string[]>>;
    return byAgent((m) => raw[m] ?? []);
  } catch {
    return byAgent(() => []);
  }
}

export function rememberClosedAgent(mode: AgentMode, path: string, closed: boolean): void {
  const all = readClosedAgents();
  if (closed) all[mode].add(path);
  else all[mode].delete(path);
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(AGENT_MODES.map((m) => [m, [...all[m]]]))));
  window.dispatchEvent(new Event(EVENT));
}
