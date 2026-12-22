import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_PAINT, isProgramSync, RELEASE_PAINT, REPRINT_AWAIT_MS, REPRINT_AWAIT_SHORT_MS, REPRINT_MAX_MS, REPRINT_POUR_MAX_MS, REPRINT_QUIET_MS, REPRINT_SETTLE_MS, reprintHold } from './reprintHold';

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

describe('reprintHold after a resize: a very large chat', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const ERASE = '\x1b[2J\x1b[3J\x1b[H';
  const pour = (h: ReturnType<typeof reprintHold>, pieces: number, everyMs: number, size = 1_000) => {
    for (let i = 0; i < pieces; i++) { vi.advanceTimersByTime(everyMs); h.write('x'.repeat(size)); }
  };

  it('waits out the silence between the erase and the chat', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    vi.advanceTimersByTime(900);
    h.write(ERASE);
    h.write('small frame');
    vi.advanceTimersByTime(700);
    expect(wrote).toEqual([]);
    pour(h, 100, 1);
    expect(wrote).toEqual([]);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
    expect(wrote[1]).toBe(RELEASE_PAINT);
  });

  it('holds a reprint that arrives slowly to its end', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    pour(h, 1_000, 5);
    expect(wrote).toEqual([]);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
  });

  it('shows again when the chat is in and the agent goes on printing a little at a time', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    pour(h, 100, 1);
    pour(h, 50, 20, 40);
    expect(wrote.length).toBeGreaterThan(0);
  });

  it('a short chat is not kept waiting', () => {
    const { term, wrote } = fake(100, 100);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE + 'short');
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
  });

  it('never waits for a chat that does not come', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    vi.advanceTimersByTime(REPRINT_AWAIT_MS + REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
  });

  it('a clear you typed just after a resize shows at once', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.entered();
    h.write(ERASE + '$ ');
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(wrote).toHaveLength(2);
  });

  it('a busy machine may take seconds to answer the resize', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    vi.advanceTimersByTime(6_000);
    h.write(ERASE);
    vi.advanceTimersByTime(1_000);
    expect(wrote).toEqual([]);
  });

  it('a size the pane was holding lands with the reprint, not on the wipe before it', () => {
    const { term, wrote } = fake(5_000);
    const order: string[] = [];
    const h = reprintHold(term, () => order.push(`size after ${wrote.length}`));
    h.write('spinner');
    h.resized();
    h.write('\x1b[30A\x1b[0J'); // Antigravity wipes, goes silent, then prints the chat
    expect(h.holding()).toBe(true);
    vi.advanceTimersByTime(300);
    h.write(`\x1b[3J${'x'.repeat(30_000)}`);
    expect(order).toEqual(['size after 0']);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS * 3);
    expect(h.holding()).toBe(false);
    expect(order).toEqual(['size after 0', 'size after 1']); // once, right before the whole picture
    expect(wrote[1]!.startsWith(HOLD_PAINT)).toBe(true);
  });

  it('one resize is answered once: later clears are the program’s own', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    pour(h, 100, 1);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
    h.write(ERASE + 'built in 90ms');
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(wrote).toHaveLength(4);
  });

  it('a resize during a reprint is answered by the next one', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    pour(h, 100, 1);
    h.resized();
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
    h.write(ERASE);
    vi.advanceTimersByTime(1_000);
    expect(wrote).toHaveLength(2);
  });

  const WIPE = '\x1b[?2026h\x1b[?25l\r\x1b[36A\x1b[J';

  it('holds from the wipe before the erase, so the pane is never blank', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(WIPE);
    vi.advanceTimersByTime(1_000);
    h.write(ERASE);
    vi.advanceTimersByTime(340);
    pour(h, 100, 1);
    expect(wrote).toEqual([]);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
  });

  it('a wipe with no reprint behind it shows, and is waited for once', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(WIPE);
    vi.advanceTimersByTime(REPRINT_AWAIT_MS + REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
    h.write(WIPE);
    expect(wrote).toHaveLength(3);
  });

  it('a medium chat is held from its wipe too, but waited for less', () => {
    const { term, wrote } = fake(270, 270);
    const h = reprintHold(term);
    h.resized();
    h.write(WIPE);
    vi.advanceTimersByTime(300);
    expect(wrote).toEqual([]);
    vi.advanceTimersByTime(REPRINT_AWAIT_SHORT_MS);
    expect(wrote).toHaveLength(2);
  });

  it('a wipe is ordinary output without a resize, with nothing scrolled off, or for a prompt of a few lines', () => {
    const idle = fake(9_000, 9_000);
    reprintHold(idle.term).write(WIPE);
    expect(idle.wrote).toEqual([WIPE]);
    const fresh = fake(0, 0);
    const h = reprintHold(fresh.term);
    h.resized(); h.write(WIPE);
    expect(fresh.wrote).toEqual([WIPE]);
    const shell = fake(9_000, 9_000);
    const g = reprintHold(shell.term);
    g.resized(); g.write('\r\x1b[2A\x1b[J$ ');
    expect(shell.wrote).toHaveLength(1);
  });

  it('lets go even when every timer comes late (a hidden or very busy window)', () => {
    const { term, wrote } = fake(100, 100);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE + 'short');
    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(Date.now() + 900); // the clock runs on while the timer waits its turn
      vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    }
    expect(wrote).toHaveLength(2);
  });

  it('a clear you typed while a reprint is held is not waited on', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    h.entered();
    h.write(ERASE + '$ ');
    vi.advanceTimersByTime(REPRINT_QUIET_MS);
    expect(wrote).toHaveLength(2);
  });

  it('a second erase starts the wait again', () => {
    const { term, wrote } = fake(9_000, 9_000);
    const h = reprintHold(term);
    h.resized();
    h.write(ERASE);
    pour(h, 100, 1);
    h.write(ERASE);
    vi.advanceTimersByTime(400);
    expect(wrote).toEqual([]);
    pour(h, 100, 1);
    vi.advanceTimersByTime(REPRINT_SETTLE_MS);
    expect(wrote).toHaveLength(2);
  });
});
