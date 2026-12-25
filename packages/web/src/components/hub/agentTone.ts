import type { StationState } from '../../lib/dock/stations';

export type TabAgentState = StationState;

// A tab (or another worktree's agent) wears its agent's state: quiet when idle,
// tinted when it wants a look (the state word carries the meaning; colour only supports it). "Needs you" is unmistakably amber.
export const TAB_TONE: Partial<Record<TabAgentState, string>> = {
  working: 'border-sky-400/25 bg-sky-400/[0.07]',
  needs_you: 'border-amber-400/50 bg-amber-400/[0.12] text-amber-100',
};
// A slow breathing glow (index.css .pill-breathe-*) while it works or waits on you; still under reduced motion.
export const BREATHE: Partial<Record<TabAgentState, string>> = { working: 'pill-breathe-working', needs_you: 'pill-breathe-needs' };

const RANK: TabAgentState[] = ['needs_you', 'working', 'idle', 'offline'];
/** The state that most wants a look (a tab group shows its loudest member); null for none. */
export function urgentState(states: (TabAgentState | null | undefined)[]): TabAgentState | null {
  for (const r of RANK) if (states.includes(r)) return r;
  return null;
}
