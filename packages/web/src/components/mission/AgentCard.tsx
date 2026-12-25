import type { StationState } from '../../lib/dock/stations';

// The selected agent's shape (from a station) and the box keys that act on it;
// its line in the strip is AgentLine.
export type CardAgent = {
  agentId: string;
  name: string;
  mode: string;
  state: StationState;
  /** Open calls to the human: a needs-you agent can dismiss them. */
  calls: { id: string; title: string }[];
};
export type CardKey = 'send' | 'steer' | 'interrupt' | 'open';

/** The box input's keys while an agent is selected; null = the box's own.
 * Off the Mac, Ctrl stands in for ⌘, and Ctrl+C with text `selected` copies it. */
export function agentCardKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }, { mac, selected }: { mac: boolean; selected: boolean }): CardKey | null {
  const mod = mac ? e.metaKey : e.metaKey !== e.ctrlKey;
  if (e.key === 'Enter' && !e.shiftKey) return mod ? 'steer' : e.ctrlKey ? null : 'send';
  if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') return selected && !mac ? null : 'interrupt';
  if (mod && !(mac && e.ctrlKey) && e.key.toLowerCase() === 'o') return 'open';
  return null;
}
