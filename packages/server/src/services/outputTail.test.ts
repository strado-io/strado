import { describe, expect, it } from 'vitest';
import { appendTail, OUTPUT_TAIL_MAX } from './outputTail.js';

describe('appendTail', () => {
  it('keeps the newest output, never much over the limit', () => {
    let t = '';
    for (let i = 0; i < 40; i++) t = appendTail(t, String(i % 10).repeat(100_000));
    expect(t.length).toBeGreaterThanOrEqual(OUTPUT_TAIL_MAX);
    expect(t.length).toBeLessThanOrEqual(OUTPUT_TAIL_MAX * 1.25);
    expect(t.endsWith('9'.repeat(100_000))).toBe(true);
  });

  it('does not copy the whole tail for every piece', () => {
    let t = 'y'.repeat(OUTPUT_TAIL_MAX);
    let cuts = 0;
    for (let i = 0; i < 5_000; i++) { const n = appendTail(t, 'x'.repeat(720)); if (n.length < t.length) cuts += 1; t = n; }
    expect(cuts).toBeLessThan(10);
  });
});
