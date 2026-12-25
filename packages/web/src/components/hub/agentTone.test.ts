import { describe, expect, it } from 'vitest';
import { TAB_TONE, urgentState } from './agentTone';

describe('agentTone', () => {
  it('urgentState: needs you > working > idle > offline; none → null', () => {
    expect(urgentState(['idle', 'working', 'needs_you'])).toBe('needs_you');
    expect(urgentState(['offline', 'idle'])).toBe('idle');
    expect(urgentState([null, undefined])).toBeNull();
  });
  // What the tinted states look like on a tab: TabStrip.test.tsx.
  it('only states that want a look are tinted; working is sky', () => {
    expect(TAB_TONE.idle).toBeUndefined();
    expect(TAB_TONE.offline).toBeUndefined();
    expect(TAB_TONE.working).toMatch(/sky/);
  });
});
