import { describe, expect, it } from 'vitest';
import { findOwningRepo, worktreeRootsFor } from './worktreeRoot.js';

const HOME = '/u/.strado';
const repo = {
  id: 'site',
  path: '/u/dev/site',
};

describe('worktreeRootsFor', () => {
  it('is exactly the canonical root — no sibling, no .claude', () => {
    // Strict on purpose: the sidebar filters by this same predicate, so
    // anything outside <home>/worktrees/<id> is neither shown nor operable.
    expect(worktreeRootsFor(HOME, repo)).toEqual(['/u/.strado/worktrees/site']);
  });

  it('returns [] for an id that is not a safe path segment', () => {
    // A repo with a hostile id owns nothing; throwing here would 500 every
    // ownership scan that iterates the repo list.
    expect(worktreeRootsFor(HOME, { id: '..' })).toEqual([]);
  });
});

describe('findOwningRepo', () => {
  it('does not claim arbitrary paths inside the checkout', () => {
    expect(findOwningRepo([repo], '/u/dev/site/src/index.ts', HOME)).toBeUndefined();
  });
});
