import type { Worktree } from '../types';

export function isRunning(w: Worktree): boolean {
  const s = w.process.status;
  // 'stopping' still holds its port — it belongs in the running list until it is gone.
  return s === 'running' || s === 'starting' || s === 'stopping' || !!w.process.external;
}
