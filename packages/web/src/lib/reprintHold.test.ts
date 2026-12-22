import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_PAINT, isProgramSync, RELEASE_PAINT, REPRINT_MAX_MS, REPRINT_POUR_MAX_MS, REPRINT_QUIET_MS, reprintHold } from './reprintHold';

const fake = (baseY = 0, viewportY = 0) => {
  const wrote: string[] = [];
  const active = { baseY, viewportY };
  const scrollToLine = vi.fn();
  const term = { buffer: { active }, scrollToLine, write: (d: string, cb?: () => void) => { wrote.push(d); cb?.(); } } as unknown as Terminal;
  return { term, wrote, active, scrollToLine };
};

describe('reprintHold: an agent that reprints its whole chat on a resize changes the picture once', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('ordinary output is written at once, untouched', () => {
    const { term, wrote } = fake();
    const after = vi.fn();
    reprintHold(term).write('hello', after);
    expect(wrote).toEqual(['hello']);
    expect(after).toHaveBeenCalled();
  });

  it('from the erase on, keeps every piece and writes them together, paint held, when it goes quiet', () => {
    const { term, wrote } = fake();
    const h = reprintHold(term);
    h.write('\x1b[2J\x1b[3J\x1b[Hone\r\n');
    for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(REPRINT_QUIET_MS - 10); h.write(`${i}\r\n`); }
    expect(wrote).toEqual([]);
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(wrote).toEqual([`${HOLD_PAINT}\x1b[2J\x1b[3J\x1b[Hone\r\n0\r\n1\r\n2\r\n3\r\n4\r\n`, RELEASE_PAINT]);
    h.write('typed');
    expect(wrote.at(-1)).toBe('typed');
  });

  it('sees an erase split between two pieces', () => {
    const { term, wrote } = fake();
    const h = reprintHold(term);
    h.write('x\x1b[');
    h.write('3');
    h.write('Jchat');
    expect(wrote).toEqual(['x\x1b[', '3']);
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(wrote[2]).toBe(`${HOLD_PAINT}Jchat`);
  });

  it('something that never goes quiet still shows', () => {
    const { term, wrote } = fake();
    const h = reprintHold(term);
    h.write('\x1b[3J');
    for (let t = 0; t < REPRINT_MAX_MS; t += 20) { vi.advanceTimersByTime(20); h.write('.'); }
    expect(wrote.length).toBeGreaterThan(0);
  });

  it('a reprint still pouring in past that is held to its end, but not for ever', () => {
    const { term, wrote } = fake();
    const h = reprintHold(term);
    const piece = 'x'.repeat(20_000);
    h.write('\x1b[3J' + piece);
    for (let t = 0; t < REPRINT_MAX_MS * 2; t += 20) { vi.advanceTimersByTime(20); h.write(piece); }
    expect(wrote).toEqual([]);
    for (let t = 0; t < REPRINT_POUR_MAX_MS; t += 20) { vi.advanceTimersByTime(20); h.write(piece); }
    expect(wrote.length).toBeGreaterThan(0);
  });

  it('keeps your place when you were reading further up; at the end it stays at the end', () => {
    const up = fake(500, 420);
    reprintHold(up.term).write('\x1b[3Jchat');
    up.active.baseY = 500;
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(up.scrollToLine).toHaveBeenCalledWith(420);
    const end = fake(500, 500);
    reprintHold(end.term).write('\x1b[3Jchat');
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(end.scrollToLine).not.toHaveBeenCalled();
  });

  it('flush writes what is kept; dispose drops it', () => {
    const a = fake(); const h = reprintHold(a.term);
    h.write('\x1b[3Jx'); h.flush();
    expect(a.wrote[0]).toBe(`${HOLD_PAINT}\x1b[3Jx`);
    const b = fake(); const g = reprintHold(b.term);
    g.write('\x1b[3Jx'); g.dispose(); vi.advanceTimersByTime(5_000);
    expect(b.wrote).toEqual([]);
  });

  it('a program’s own synchronized output is told apart from ours', () => {
    expect(isProgramSync([2026])).toBe(true);
    expect(isProgramSync([2026, 2026])).toBe(false);
    expect(isProgramSync([1049])).toBe(false);
  });
});
