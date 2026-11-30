import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import type { BlameCommit } from '../../types';
import { ago, blameLabel, mapBlameLines } from './blame';

const NOW = Date.UTC(2026, 10, 30);
const sec = (ms: number) => Math.floor((NOW - ms) / 1000);
const commit = (o: Partial<BlameCommit> = {}): BlameCommit => ({
  hash: 'h', author: 'Ann', authorMail: 'ann@x', time: sec(21 * 86_400_000), summary: 'fix the thing', message: 'fix the thing', you: false, ...o,
});

describe('ago', () => {
  it.each([
    [30_000, 'just now'],
    [5 * 60_000, '5 minutes ago'],
    [3_600_000, '1 hour ago'],
    [21 * 86_400_000, '3 weeks ago'],
    [800 * 86_400_000, '2 years ago'],
  ])('%d ms back → %s', (back, want) => {
    expect(ago(sec(back), NOW)).toBe(want);
  });
});

describe('blameLabel', () => {
  it('uncommitted, you, and someone else', () => {
    expect(blameLabel(null, NOW)).toBe('You · Uncommitted changes');
    expect(blameLabel(commit({ you: true }), NOW)).toBe('You, 3 weeks ago · fix the thing');
    expect(blameLabel(commit(), NOW)).toBe('Ann, 3 weeks ago · fix the thing');
  });
});

describe('mapBlameLines', () => {
  const run = (doc: string, lines: (string | null)[], spec: { from: number; to?: number; insert?: string }) => {
    const s = EditorState.create({ doc });
    const tr = s.update({ changes: spec });
    return mapBlameLines(lines, tr.changes, s.doc, tr.newDoc);
  };
  const L = ['h1', 'h2', 'h3'];
  it('a new line typed above line 2 is uncommitted; the rest shift', () => {
    expect(run('a\nb\nc', L, { from: 2, insert: 'x\n' })).toEqual(['h1', null, 'h2', 'h3']);
  });
  it('an edit inside line 3 makes it uncommitted', () => {
    expect(run('a\nb\nc', L, { from: 5, insert: 'z' })).toEqual(['h1', 'h2', null]);
  });
  it('a file with no blame stays without blame after an edit', () => {
    expect(run('a\nb', [], { from: 0, insert: 'x' })).toEqual([]);
  });
  it('deleting a line next to an identical one keeps the survivor\'s own commit, through undo too', () => {
    const s0 = EditorState.create({ doc: 'a\n}\n}\nz' });
    const del = s0.update({ changes: { from: 2, to: 4 } });
    const after = mapBlameLines(['A', 'B', 'C', 'D'], del.changes, s0.doc, del.newDoc);
    expect(after).toEqual(['A', 'C', 'D']);
    const undo = del.changes.invert(s0.doc);
    expect(mapBlameLines(after, undo, del.newDoc, s0.doc)).toEqual(['A', null, 'C', 'D']);
  });
  it('a file ending in a newline gets no blame on its empty last line after an edit', () => {
    expect(run('a\nb\n', ['h1', 'h2'], { from: 0, insert: 'x' })).toEqual([null, 'h2']);
    expect(run('a\nb\n', ['h1', 'h2'], { from: 4, insert: 'c\n' })).toEqual(['h1', 'h2', null]);
  });
  it('deleting the final newline keeps the last line\'s commit; typing on the trailing empty line is uncommitted', () => {
    expect(run('a\nb\n', ['h1', 'h2'], { from: 3, to: 4 })).toEqual(['h1', 'h2']);
    expect(run('a\nb\n', ['h1', 'h2'], { from: 4, insert: 'c' })).toEqual(['h1', 'h2', null]);
  });
  it('deleting line 1 entirely drops it', () => {
    expect(run('a\nb\nc', L, { from: 0, to: 2 })).toEqual(['h2', 'h3']);
  });
});
