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

// An erase that answers a resize is known to be a reprint, so it is held to its
// real end. Antigravity erases, goes silent while it lays the chat out again
// (longer the longer the chat: 340ms at 14,000 lines) and only then prints it.
/** The first erase this soon after a resize answers it (seconds, on a busy machine with a long chat). */
const RESIZE_ANSWER_MS = 10_000;
/** With a long chat on screen, the silence after the erase may last this long. */
export const REPRINT_AWAIT_MS = 2_000;
/** With a shorter one, only the erase itself is waited for, and this long. */
export const REPRINT_AWAIT_SHORT_MS = 600;
/** What counts as a long chat, in lines scrolled off the screen. */
const LONG_CHAT_LINES = 400;
/** Before the erase Antigravity wipes the screen it drew: up over most of it, erase down. A prompt goes up a line or two. */
const WIPE = /\x1b\[(\d+)A\x1b\[0?J/;
const WIPE_ROWS = 8;
/** The chat itself, not the small frame some agents draw first. */
const CHAT_CHARS = 20_000;
/** Then it is over after this long without output... */
export const REPRINT_SETTLE_MS = 120;
/** ...or once it only trickles: the agent is back to its own work. */
const TRICKLE_WINDOW_MS = 250;
const TRICKLE_CHARS = 5_000;
/** Whatever happens, the picture moves again after this. */
const RESIZE_REPRINT_MAX_MS = 15_000;
/** A timer this late means the window was busy: output may be waiting behind it. */
const LATE_MS = 30;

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
  /** The program was told a new size: an erase that follows is a reprint. */
  resized(): void;
  /** Enter was pressed: an erase that follows is what was asked for (`clear`). */
  entered(): void;
  /** A reprint is being kept: the picture changes when it ends. */
  holding(): boolean;
  /** Write what is kept now (the socket closed). */
  flush(): void;
  dispose(): void;
};

/** `beforeWrite` runs right before output reaches the terminal: where a size the pane was holding is taken. */
export function reprintHold(term: Terminal, beforeWrite: () => void = () => {}): ReprintHold {
  let kept: string[] | null = null;
  let afters: (() => void)[] = [];
  let since = 0;
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resizedAt = -Infinity;
  let answersResize = false;
  let erased = false;
  let wipeFor = -Infinity; // the resize whose wipe was already waited on
  let erasedAt = 0;
  let windowAt = 0;
  let windowSize = 0;
  let tail = ''; // the erase may be split between two pieces

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = undefined; }
    if (!kept) return;
    const data = kept.join('');
    const done = afters;
    kept = null;
    afters = [];
    // Answered, unless the size changed again since: that brings another reprint.
    if (erased && resizedAt <= erasedAt) resizedAt = -Infinity;
    beforeWrite();
    // Reading further up: stay about as far from the end as before.
    const { baseY, viewportY } = term.buffer.active;
    const up = baseY - viewportY;
    term.write(HOLD_PAINT + data, () => {
      if (up > 0) term.scrollToLine(Math.max(0, term.buffer.active.baseY - up));
      term.write(RELEASE_PAINT, () => { for (const f of done) f(); });
    });
  };

  /** Look again in `ms`; if that comes late, let the waiting output in first (once: in a hidden window every timer is late). */
  const lookIn = (ms: number, then: () => void, again = true) => {
    if (timer) clearTimeout(timer);
    const due = Date.now() + ms;
    timer = setTimeout(() => {
      if (again && Date.now() - due > LATE_MS) lookIn(ms, then, false);
      else then();
    }, ms);
  };

  const holdResizeReprint = () => {
    const now = Date.now();
    const left = RESIZE_REPRINT_MAX_MS - (now - since);
    if (left <= 0) { flush(); return; }
    if (size >= CHAT_CHARS && now - windowAt >= TRICKLE_WINDOW_MS) {
      if (windowSize < TRICKLE_CHARS) { flush(); return; }
      windowAt = now;
      windowSize = 0;
    }
    lookIn(Math.min(REPRINT_SETTLE_MS, left), () => {
      const long = term.buffer.active.baseY >= LONG_CHAT_LINES;
      const wait = long ? REPRINT_AWAIT_MS : erased ? 0 : REPRINT_AWAIT_SHORT_MS;
      if (size < CHAT_CHARS && Date.now() - erasedAt < wait) holdResizeReprint();
      else flush();
    });
  };

  return {
    resized() { resizedAt = Date.now(); },
    entered() { resizedAt = -Infinity; },
    write(data, after) {
      const erases = (tail + data).includes(ERASE);
      tail = data.length >= ERASE.length ? data.slice(1 - ERASE.length) : (tail + data).slice(1 - ERASE.length);
      const now = Date.now();
      const answering = now - resizedAt < RESIZE_ANSWER_MS;
      const wipes = !kept && !erases && answering && wipeFor !== resizedAt
        && term.buffer.active.baseY > 0 && Number(WIPE.exec(data)?.[1] ?? 0) >= WIPE_ROWS;
      if (!kept && !erases && !wipes) { beforeWrite(); term.write(data, after); return; }
      if (!kept) { kept = []; since = now; size = 0; answersResize = erased = false; }
      if (wipes) wipeFor = resizedAt;
      if (wipes || (erases && answering)) {
        answersResize = true;
        erased = erases;
        erasedAt = windowAt = now;
        size = windowSize = 0;
      } else if (erases) {
        answersResize = false; // not the resize's: a `clear` typed meanwhile
      }
      kept.push(data);
      size += data.length;
      windowSize += data.length;
      if (after) afters.push(after);
      if (answersResize) { holdResizeReprint(); return; }
      if (timer) clearTimeout(timer);
      const held = Date.now() - since;
      const left = (size > POUR_CHARS_PER_MS * held ? REPRINT_POUR_MAX_MS : REPRINT_MAX_MS) - held;
      if (left <= 0) flush();
      else timer = setTimeout(flush, Math.min(REPRINT_QUIET_MS, left));
    },
    holding: () => kept !== null,
    flush,
    dispose() { if (timer) clearTimeout(timer); kept = null; afters = []; },
  };
}
