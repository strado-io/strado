import { beforeEach, describe, expect, it, vi } from 'vitest';

const createRemote = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ api: { runners: { createRemote } } }));
vi.mock('../telemetry', () => ({ track: vi.fn() }));
import { startWorktreeJob } from './worktreeJob';

const payload = { repoId: 'r', ticketId: '', title: 'x', sourceWorktree: '/r', runnerId: 'box' };

describe('startWorktreeJob on a runner', () => {
  beforeEach(() => { createRemote.mockReset().mockResolvedValue({ jobId: 'j' }); });

  it('sends the chosen branch', async () => {
    await startWorktreeJob('ws', { ...payload, sourceBranch: 'master' });
    expect(createRemote).toHaveBeenCalledWith('ws', expect.objectContaining({ sourceBranch: 'master' }));
  });

  it('asks for a branch instead of guessing one', async () => {
    await expect(startWorktreeJob('ws', payload)).rejects.toThrow(/source branch/);
    expect(createRemote).not.toHaveBeenCalled();
  });
});
