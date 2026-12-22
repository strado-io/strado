/** How much of a terminal's output is kept, in chars (ptyd keeps the same). */
export const OUTPUT_TAIL_MAX = 2 * 1024 * 1024;
const SLACK = OUTPUT_TAIL_MAX / 4;

/**
 * Adds output to a kept tail. Cutting copies the whole tail, so it is only cut
 * once it is a quarter over: cutting on every piece cost over a second when an
 * agent reprinted a long chat in thousands of pieces.
 */
export function appendTail(tail: string, text: string): string {
  const next = tail + text;
  return next.length > OUTPUT_TAIL_MAX + SLACK ? next.slice(next.length - OUTPUT_TAIL_MAX) : next;
}
