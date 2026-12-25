// Start making a worktree: on this machine, or on a runner that clones the
// repo itself. Enqueue only; the caller follows the job's named steps
// (useJobSteps) and learns the new worktree's path from its result.
import { api } from '../api';
import { track } from '../telemetry';
import type { CreatePayload } from '../components/NewWorktreeDialog';

export async function startWorktreeJob(wsId: string, payload: CreatePayload) {
  if (payload.runnerId) {
    // The runner has no default of its own, and a guessed 'main' breaks a repo on 'master'.
    if (!payload.sourceBranch) throw new Error('Choose a source branch first: this repo’s current branch isn’t known.');
    track('worktree_created_remote');
    return api.runners.createRemote(wsId, {
      runnerId: payload.runnerId,
      repoId: payload.repoId,
      ticketId: payload.ticketId,
      ticketProvider: payload.ticketProvider,
      title: payload.title,
      sourceBranch: payload.sourceBranch,
    });
  }
  track('worktree_created');
  return api.worktrees.create(wsId, payload);
}
