import { describe, expect, it } from 'vitest';
import { isRunning } from './filters';
import type { Worktree } from '../types';

function wt(over: Partial<Worktree> & { path: string }): Worktree {
  return {
    repoId: 'r', branch: 'b', head: 'h', prunable: false, tracked: true,
    meta: { repoId: 'r', ticketId: 'FD-1', title: 'T', linkedFrom: null, linkedAt: null, port: null, env: {}, lastStartedAt: null },
    process: { status: 'idle', pid: null, startedAt: null, port: null, detectedUrl: null, exitCode: null },
    ...over,
  } as Worktree;
}

describe('filters', () => {
  it('isRunning true for running/starting/external', () => {
    expect(isRunning(wt({ path: '/a', process: { status: 'running' } as any }))).toBe(true);
    expect(isRunning(wt({ path: '/b', process: { status: 'idle' } as any }))).toBe(false);
  });
});
