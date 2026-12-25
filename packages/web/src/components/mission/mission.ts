// Stations → what Mission Control shows: the agents in scope and the selected
// agent's line.
import type { StationDto } from '../../api';
import { scopeStations, sortStations, stateOf, type ScopedStation } from '../../lib/dock/stations';
import type { CardAgent } from './AgentCard';

/** A Focus's local worktrees (members are `local:<path>`); null with no Focus open. */
export const focusWorktreesOf = (focus: { members: string[] } | null | undefined): string[] | null =>
  focus ? focus.members.filter((m) => m.startsWith('local:')).map((m) => m.slice('local:'.length)) : null;

export const missionStations = (stations: StationDto[], focusWorktrees: string[] | null): ScopedStation[] =>
  sortStations(scopeStations(stations, focusWorktrees));

export const cardAgent = (s: StationDto): CardAgent => ({
  agentId: s.agentId, name: s.alias || s.name, mode: s.mode, state: stateOf(s),
  calls: s.calls.map((c) => ({ id: c.id, title: c.title })),
});
