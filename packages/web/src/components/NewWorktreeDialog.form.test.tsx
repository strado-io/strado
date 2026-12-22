import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { RepoConfig, Worktree } from '../types';
import { runFormAction } from '../lib/openForm';
import { NewWorktreeDialog } from './NewWorktreeDialog';

const repo = (id: string) => ({ id, name: id, path: `/${id}` }) as RepoConfig;
const wt = (repoId: string, path: string, branch: string) => ({ path, repoId, branch, meta: null, process: { status: 'idle' } }) as unknown as Worktree;

it('an agent fills the New worktree form: title, project (its branch follows) and source branch, then Create', async () => {
  const onSubmit = vi.fn();
  render(<NewWorktreeDialog repos={[repo('api'), repo('web')]} worktrees={[wt('api', '/api', 'main'), wt('web', '/web', 'master'), wt('web', '/w/x', 'feat/x')]}
    onCancel={() => {}} onSubmit={onSubmit} />);
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    const r = await runFormAction('form.fill', { fields: { Project: 'web', Title: 'Fix login', 'Source branch': 'feat' } }, false);
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/- Project: web \(one of: api, web\)/);
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Fix login');
    expect(onSubmit).not.toHaveBeenCalled();
    await runFormAction('form.submit', {}, true);
  } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ repoId: 'web', title: 'Fix login', sourceBranch: 'feat/x' }));
});
