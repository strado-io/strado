// What the Dock shows for intercom stations: one light per tab
// (calling you / working / idle / offline).
import type { StationDto } from '../../api';

export type Light = 'calling' | 'working' | 'idle' | 'offline';

export function lightOf(s: StationDto): Light {
  if (s.needsYou || s.calls.length > 0) return 'calling';
  if (!s.live) return 'offline';
  if (s.lifecycle === 'working') return 'working';
  return 'idle';
}

const STATUS: Record<Light, string> = { calling: 'calling you', working: 'working', idle: 'idle', offline: 'offline' };
export const statusText = (l: Light): string => STATUS[l];

const MODE_ORDER = ['claude', 'codex', 'opencode', 'pi', 'antigravity', 'shell'];
const tabOrder = (a: StationDto, b: StationDto) =>
  (MODE_ORDER.indexOf(a.mode) + 1 || 99) - (MODE_ORDER.indexOf(b.mode) + 1 || 99) || Number(a.sessionId) - Number(b.sessionId) || a.sessionId.localeCompare(b.sessionId);

// Mission Control: one state per station (strip and box), its live line,
// the order to show them in, and which ones to show (this Focus or the workspace).
export type StationState = 'needs_you' | 'working' | 'idle' | 'offline';

export function stateOf(s: StationDto): StationState {
  if (s.needsYou || s.calls.length > 0 || (s.approvals?.length ?? 0) > 0) return 'needs_you';
  if (!s.live) return 'offline';
  if (s.lifecycle === 'working') return 'working';
  return 'idle';
}

const STATE_WORD: Record<StationState, string> = { needs_you: 'needs you', working: 'working', idle: 'idle', offline: 'offline' };
export const stateWord = (state: StationState): string => STATE_WORD[state];

const firstLine = (text: string): string => text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';

/** The tool line while working ("Bash: npm test"); after, "done: " and the last answer's first line. */
export function activityLine(s: StationDto): string {
  if (stateOf(s) === 'working') return s.activity?.text.trim() ?? '';
  const done = s.lastResult ? firstLine(s.lastResult.text) : '';
  return done ? `done: ${done}` : '';
}

/** Worktree, then tab order: a fixed place per agent, never moved by its state
 * (the pill's colour says that). A new array. */
export function sortStations<T extends StationDto>(stations: T[]): T[] {
  return [...stations].sort((a, b) => a.worktreeName.localeCompare(b.worktreeName) || tabOrder(a, b));
}

export type StationScope = 'focus' | 'workspace';
export type ScopedStation = StationDto & { outside?: true };

/** In a Focus: its worktrees' stations, plus anyone else in the workspace who
 * needs you (flagged `outside`, shown with its worktreeName). No Focus open: the workspace. */
export function scopeStations(stations: StationDto[], opts: { scope: StationScope; focusWorktrees: string[] | null }): ScopedStation[] {
  if (opts.scope === 'workspace' || !opts.focusWorktrees) return stations;
  const inFocus = new Set(opts.focusWorktrees);
  return stations.flatMap((s): ScopedStation[] => {
    if (inFocus.has(s.worktreePath)) return [s];
    return stateOf(s) === 'needs_you' ? [{ ...s, outside: true }] : [];
  });
}
