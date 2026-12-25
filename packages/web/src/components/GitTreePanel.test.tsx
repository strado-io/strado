import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const git = vi.hoisted(() => ({ log: vi.fn(), commitInfo: vi.fn(), commitDiff: vi.fn() }));
vi.mock('../api', () => ({ api: { worktrees: { git } }, ApiClientError: class extends Error {} }));
vi.mock('../hooks/useWorkspace', () => ({ useWorkspace: () => ({ workspace: { id: 'w1' } }) }));

import { announceGitChange } from './GitPill';
import { GitTreePanel } from './GitTreePanel';

const commit = (hash: string, subject: string) => ({ hash, subject, parents: [], author: 'Ann B', date: new Date().toISOString(), refs: [] });

beforeEach(() => {
  git.log.mockReset().mockResolvedValue({ head: 'c1', commits: [commit('c1', 'first'), commit('c2', 'second')] });
  git.commitInfo.mockReset();
});

describe('GitTreePanel', () => {
  it('reloads when this worktree was pulled, pushed or refreshed', async () => {
    render(<GitTreePanel worktreePath="/wt" />);
    await screen.findByText('first');
    git.log.mockResolvedValue({ head: 'c3', commits: [commit('c3', 'pulled')] });
    act(() => announceGitChange('/other'));
    expect(git.log).toHaveBeenCalledTimes(1);
    act(() => announceGitChange('/wt'));
    expect(await screen.findByText('pulled')).toBeInTheDocument();
  });

  it('the error of one commit goes away with the next', async () => {
    git.commitInfo.mockRejectedValueOnce(new Error('brief trouble'))
      .mockResolvedValue({ hash: 'c2', author: 'Ann', date: new Date().toISOString(), message: 'second, in full', files: [] });
    render(<GitTreePanel worktreePath="/wt" />);
    fireEvent.click(await screen.findByText('first'));
    await screen.findByText('brief trouble');
    fireEvent.click(screen.getByText('second'));
    await screen.findByText('second, in full');
    expect(screen.queryByText('brief trouble')).toBeNull();
  });

  it('a failed search says so, not "No matching commits"', async () => {
    render(<GitTreePanel worktreePath="/wt" />);
    await screen.findByText('first');
    git.log.mockRejectedValueOnce(new Error('timed out'));
    fireEvent.change(screen.getByLabelText('Search commits'), { target: { value: 'x' } });
    expect(await screen.findByText("Couldn't search: timed out")).toBeInTheDocument();
  });
});
