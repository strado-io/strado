import { describe, expect, it } from 'vitest';
import { BREATHE, TAB_TONE, urgentState } from './agentTone';

describe('agentTone', () => {
  it('urgentState: needs you > working > idle > offline; none → null', () => {
    expect(urgentState(['idle', 'working', 'needs_you'])).toBe('needs_you');
    expect(urgentState(['offline', 'idle'])).toBe('idle');
    expect(urgentState([null, undefined])).toBeNull();
  });
  it('only states that want a look are tinted; working and needs you breathe; needs you is amber', () => {
    expect(TAB_TONE.idle).toBeUndefined();
    expect(TAB_TONE.offline).toBeUndefined();
    expect(TAB_TONE.needs_you).toMatch(/amber/);
    expect(TAB_TONE.working).toMatch(/sky/);
    expect(BREATHE.working).toBe('pill-breathe-working');
    expect(BREATHE.needs_you).toBe('pill-breathe-needs');
  });
});
