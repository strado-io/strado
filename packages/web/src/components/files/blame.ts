// The editor's line blame: how long ago, the cursor-line label, and keeping
// each line's commit attached to it while the buffer is edited.
import { type ChangeSet, MapMode, type Text } from '@codemirror/state';
import type { BlameCommit } from '../../types';

const UNITS: [number, string][] = [
  [365 * 86_400, 'year'],
  [30 * 86_400, 'month'],
  [7 * 86_400, 'week'],
  [86_400, 'day'],
  [3_600, 'hour'],
  [60, 'minute'],
];

/** `time` (unix seconds) relative to `nowMs`: 'just now', '5 minutes ago', '3 weeks ago'. */
export function ago(time: number, nowMs: number): string {
  const d = Math.max(0, Math.floor(nowMs / 1000) - time);
  for (const [size, name] of UNITS) {
    const n = Math.floor(d / size);
    if (n >= 1) return `${n} ${name}${n === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}

/** The note at the end of the cursor line. null = a line that isn't committed. */
export function blameLabel(c: BlameCommit | null, nowMs: number): string {
  if (!c) return 'You · Uncommitted changes';
  return `${c.you ? 'You' : c.author}, ${ago(c.time, nowMs)} · ${c.summary}`;
}

/** Carry each line's commit through an edit: a line that kept its text keeps
 * its commit; a new or changed line is uncommitted (null). */
export function mapBlameLines(lines: (string | null)[], changes: ChangeSet, oldDoc: Text, newDoc: Text): (string | null)[] {
  // No blame (not in git): nothing to carry, and nothing becomes 'uncommitted'.
  if (!lines.length) return lines;
  // Every real line, but not the empty one after a final newline (git has no line there).
  const size = newDoc.lines - (newDoc.line(newDoc.lines).length === 0 ? 1 : 0);
  const out: (string | null)[] = new Array(size).fill(null);
  const n = Math.min(lines.length, oldDoc.lines);
  for (let i = 1; i <= n; i++) {
    const hash = lines[i - 1];
    if (!hash) continue;
    const old = oldDoc.line(i);
    // A deleted line maps nowhere (TrackAfter), so it can't land on an identical neighbour.
    const pos = changes.mapPos(old.from, 1, MapMode.TrackAfter);
    if (pos === null) continue;
    const now = newDoc.lineAt(pos);
    if (now.number <= size && now.from === pos && now.text === old.text && out[now.number - 1] === null) out[now.number - 1] = hash;
  }
  return out;
}
