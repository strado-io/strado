import type { Terminal } from '@xterm/xterm';

// Some agents (Antigravity, Codex without the alternate screen) answer every
// resize by erasing the screen and the scrollback and printing the whole
// conversation again: megabytes, in thousands of pieces. Painted as it comes,
// the chat visibly scrolls from its first line to its last. Here the picture
// is held from the erase until the reprint ends, then changes once.

/** Erase scrollback: what starts a reprint. */
const ERASE = '\x1b[3J';
/** The reprint is over after this long without output (its pieces come under 20ms apart). */
export const REPRINT_QUIET_MS = 60;
/** Not held longer than this: something that keeps printing (a build after `clear`) must show. */
export const REPRINT_MAX_MS = 1_000;
/** Unless it is still pouring in, as only a reprint does: then up to this. */
export const REPRINT_POUR_MAX_MS = 5_000;
const POUR_CHARS_PER_MS = 300;

/**
 * Synchronized output for our own use. XtermPane swallows a program's plain
 * 2026 (one that never ends would freeze the pane); the doubled parameter is
 * how it tells ours apart, and xterm reads it as 2026.
 */
export const HOLD_PAINT = '\x1b[?2026;2026h';
export const RELEASE_PAINT = '\x1b[?2026;2026l';
/** Whether a program (not us) asked for synchronized output. */
export const isProgramSync = (params: (number | number[])[]): boolean => params[0] === 2026 && params[1] !== 2026;

export type ReprintHold = {
  /** Write output, or keep it while a reprint is coming in. */
  write(data: string, after?: () => void): void;
  /** Write what is kept now (the socket closed). */
  flush(): void;
  dispose(): void;
};

export function reprintHold(term: Terminal): ReprintHold {
  let kept: string[] | null = null;
  let afters: (() => void)[] = [];
  let since = 0;
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tail = ''; // the erase may be split between two pieces

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = undefined; }
    if (!kept) return;
    const data = kept.join('');
    const done = afters;
    kept = null;
    afters = [];
    // Reading further up: stay about as far from the end as before.
    const { baseY, viewportY } = term.buffer.active;
    const up = baseY - viewportY;
    term.write(HOLD_PAINT + data, () => {
      if (up > 0) term.scrollToLine(Math.max(0, term.buffer.active.baseY - up));
      term.write(RELEASE_PAINT, () => { for (const f of done) f(); });
    });
  };

  return {
    write(data, after) {
      const erases = (tail + data).includes(ERASE);
      tail = data.length >= ERASE.length ? data.slice(1 - ERASE.length) : (tail + data).slice(1 - ERASE.length);
      if (!kept && !erases) { term.write(data, after); return; }
      if (!kept) { kept = []; since = Date.now(); size = 0; }
      kept.push(data);
      size += data.length;
      if (after) afters.push(after);
      if (timer) clearTimeout(timer);
      const held = Date.now() - since;
      const left = (size > POUR_CHARS_PER_MS * held ? REPRINT_POUR_MAX_MS : REPRINT_MAX_MS) - held;
      if (left <= 0) flush();
      else timer = setTimeout(flush, Math.min(REPRINT_QUIET_MS, left));
    },
    flush,
    dispose() { if (timer) clearTimeout(timer); kept = null; afters = []; },
  };
}
