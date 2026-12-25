import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoConfig, Worktree } from '../../types';
import { api } from '../../api';
import { publishTickets } from '../../hooks/tickets';
import { FocusComposer } from './FocusComposer';
import { runFormAction } from '../../lib/openForm';
import { __resetMyTickets } from './myTickets';

vi.mock('../../api', () => ({ api: {
  tickets: { myIssues: vi.fn() },
  worktrees: { create: vi.fn(), git: { branches: vi.fn() } },
} }));
type JobHandler = (evt: { type: 'progress' | 'done' | 'error'; data: unknown }) => void;
let jobHandler: JobHandler | null = null;
vi.mock('../../eventStream', () => ({
  subscribeJob: (_id: string, handler: JobHandler) => { jobHandler = handler; return () => { jobHandler = null; }; },
}));

const r1 = { id: 'r1', name: 'api', path: '/r1' } as RepoConfig;
const r2 = { id: 'r2', name: 'web', path: '/r2' } as RepoConfig;
const wt = (path: string, repoId: string, branch: string, ticketId?: string): Worktree => ({
  path, repoId, branch, meta: ticketId ? { ticketId, ticketProvider: 'jira' } : null, diffStats: null,
  process: { status: 'idle', pid: null, startedAt: null, port: null, detectedUrl: null, exitCode: null, external: false },
} as Worktree);
const worktrees = [wt('/r1/a', 'r1', 'FD-412_api', 'FD-412'), wt('/r2/b', 'r2', 'FD-412_web', 'FD-412'), wt('/r2/c', 'r2', 'feat/other')];
const issue = (key: string, summary: string) => ({ key, summary, provider: 'jira' as const, url: '', status: 'Open', category: 'new' as const, assignee: null, priority: null, estimate: null, timeSpent: null, remaining: null, timeSpentSeconds: null, remainingSeconds: null });

function mount(over: Partial<React.ComponentProps<typeof FocusComposer>> = {}) {
  const onCreate = vi.fn(async () => {}); const onClose = vi.fn(); const onStartAgent = vi.fn();
  render(<FocusComposer repos={[r1, r2]} worktrees={worktrees} remoteWorktrees={[]} onCreate={onCreate} onStartAgent={onStartAgent} onClose={onClose} {...over} />);
  return { onCreate, onClose, onStartAgent, dialog: () => screen.getByRole('dialog', { name: 'New focus' }) };
}
const box = () => screen.getByRole('textbox', { name: 'What are you working on?' });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const enter = () => fireEvent.keyDown(box(), { key: 'Enter' });
const pick = (menu: string, item: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: menu }));
  fireEvent.click(screen.getByRole(menu === 'Project' ? 'menuitemcheckbox' : 'menuitemradio', { name: item }));
};

beforeEach(() => {
  __resetMyTickets();
  vi.mocked(api.tickets.myIssues).mockReset().mockResolvedValue([issue('FD-412', 'Fix login redirect'), issue('FD-418', 'Rate limit the API')]);
  publishTickets({ configured: ['jira'] });
  vi.mocked(api.worktrees.create).mockReset().mockResolvedValue({ jobId: 'job-1' } as never);
  vi.mocked(api.worktrees.git.branches).mockReset().mockResolvedValue({ branches: ['main', 'develop'], current: 'main' } as never);
  jobHandler = null;
});

describe('FocusComposer', () => {
  it('one box: type, Enter — the first line names a Focus with nothing in it; Shift+Enter is a new line', async () => {
    const { onCreate, onClose, onStartAgent } = mount();
    expect(document.activeElement).toBe(box());
    expect(screen.queryByRole('tab')).toBeNull();
    type('Fix the flaky login test\nIt fails one run in ten');
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(onCreate).not.toHaveBeenCalled();
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Fix the flaky login test', [], undefined));
    expect(onStartAgent).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('nothing typed: nothing to create', () => {
    const { onCreate } = mount();
    expect(screen.getByRole('button', { name: 'Create focus' })).toBeDisabled();
    enter();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('a project makes a new worktree named from the first line, then the Focus with it, and the agent starts there with the task', async () => {
    const { onCreate, onStartAgent } = mount({ workspaceId: 'ws' });
    type('Login Redirect\nkeep the return url');
    pick('Agent', /Claude/);
    pick('Project', 'web');
    expect(screen.getByRole('button', { name: 'Worktree' })).toHaveTextContent('New worktree');
    enter();
    await waitFor(() => expect(api.worktrees.create).toHaveBeenCalledWith('ws', expect.objectContaining({ repoId: 'r2', title: 'login-redirect', sourceWorktree: '/r2' })));
    // r2's checkout isn't in the list, so no branch is guessed: the server reads the repo's own.
    expect(vi.mocked(api.worktrees.create).mock.calls[0]?.[1]?.sourceBranch).toBeUndefined();
    expect(onCreate).not.toHaveBeenCalled();
    await waitFor(() => expect(jobHandler).not.toBeNull());
    jobHandler!({ type: 'done', data: { result: { path: '/r2/login-redirect' } } });
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Login Redirect', ['local:/r2/login-redirect'], undefined));
    expect(onStartAgent).toHaveBeenCalledWith('/r2/login-redirect', 'claude', 'Login Redirect\nkeep the return url');
  });

  it('several projects: one worktree in each, made one after another, then one Focus with them all', async () => {
    vi.mocked(api.worktrees.create).mockResolvedValueOnce({ jobId: 'job-1' } as never).mockResolvedValueOnce({ jobId: 'job-2' } as never);
    const { onCreate, onStartAgent } = mount({ workspaceId: 'ws' });
    type('Login');
    pick('Agent', /Claude/);
    fireEvent.click(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'api' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'web' })); // the list stays open
    enter();
    await waitFor(() => expect(jobHandler).not.toBeNull());
    expect(api.worktrees.create).toHaveBeenCalledTimes(1);
    jobHandler!({ type: 'done', data: { result: { path: '/r1/login' } } });
    await waitFor(() => expect(api.worktrees.create).toHaveBeenCalledTimes(2));
    expect(onCreate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
    jobHandler!({ type: 'done', data: { result: { path: '/r2/login' } } });
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Login', ['local:/r1/login', 'local:/r2/login'], undefined));
    expect(onStartAgent).toHaveBeenCalledWith('/r1/login', 'claude', 'Login');
  });

  it('one of them fails: what was made is kept, and trying again makes only the rest', async () => {
    let n = 0;
    vi.mocked(api.worktrees.create).mockImplementation(async () => ({ jobId: `job-${++n}` }) as never);
    const { onCreate } = mount({ workspaceId: 'ws' });
    type('Login');
    fireEvent.click(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'api' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'web' }));
    enter();
    await waitFor(() => expect(jobHandler).not.toBeNull());
    jobHandler!({ type: 'done', data: { result: { path: '/r1/login' } } });
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(jobHandler).not.toBeNull());
    jobHandler!({ type: 'error', data: { message: 'branch exists' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create focus' })).toBeEnabled());
    expect(screen.getByText('branch exists')).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
    enter();
    await waitFor(() => expect(n).toBe(3));
    expect(vi.mocked(api.worktrees.create).mock.calls.map((c) => c[1]!.repoId)).toEqual(['r1', 'r2', 'r2']);
    await waitFor(() => expect(jobHandler).not.toBeNull());
    jobHandler!({ type: 'done', data: { result: { path: '/r2/login' } } });
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Login', ['local:/r1/login', 'local:/r2/login'], undefined));
  });

  it('a project\'s existing worktree joins instead of a new one', async () => {
    const { onCreate } = mount({ workspaceId: 'ws' });
    type('Other work');
    pick('Project', 'web');
    pick('Worktree', 'feat/other');
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Other work', ['local:/r2/c'], undefined));
    expect(api.worktrees.create).not.toHaveBeenCalled();
  });

  it('an agent with nowhere to run says so and waits', () => {
    const { onCreate } = mount();
    type('Explain the repo');
    pick('Agent', /Codex/);
    expect(screen.getByText(/Pick a project or a worktree for Codex/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create focus' })).toBeDisabled();
    enter();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('🎫 links a ticket: it names the Focus and brings the worktrees already on it', async () => {
    const { onCreate } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Link a ticket' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /FD-412/ }));
    expect(box()).toHaveValue('FD-412: Fix login redirect');
    expect(screen.getByRole('button', { name: 'Unlink FD-412' })).toBeInTheDocument();
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('FD-412: Fix login redirect', ['local:/r1/a', 'local:/r2/b'], { provider: 'jira', key: 'FD-412' }));
  });

  it('⑂ adds existing worktrees as chips; × takes one off', async () => {
    const { onCreate } = mount();
    type('Both sides');
    fireEvent.click(screen.getByRole('button', { name: 'Add worktrees' }));
    const picker = screen.getAllByRole('menu').at(-1)!;
    fireEvent.click(within(picker).getAllByRole('checkbox')[0]!);
    fireEvent.click(within(picker).getAllByRole('checkbox')[2]!);
    fireEvent.keyDown(window, { key: 'Escape' });
    const removes = screen.getAllByRole('button', { name: /^Remove / });
    expect(removes).toHaveLength(2);
    fireEvent.click(removes[1]!);
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Both sides', [expect.stringMatching(/^local:/)], undefined));
  });

  it('a seed worktree arrives as a chip and names the Focus', async () => {
    const { onCreate } = mount({ seedPinId: 'local:/r2/c' });
    expect(box()).toHaveValue('feat/other');
    expect(screen.getByRole('button', { name: 'Remove feat/other' })).toBeInTheDocument();
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('feat/other', ['local:/r2/c'], undefined));
  });

  it('Esc closes (a menu first)', () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('opened for you with a name and worktrees: filled in, nothing made until you press Create', async () => {
    const { onCreate } = mount({ seedName: 'Dashcam', seedPinIds: ['local:/r1/a', 'local:/r2/c'] });
    expect(box()).toHaveValue('Dashcam');
    expect(onCreate).not.toHaveBeenCalled();
    enter();
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('Dashcam', ['local:/r1/a', 'local:/r2/c'], undefined));
  });

  it('tickets that failed to load say so, and are asked for again next time', async () => {
    vi.mocked(api.tickets.myIssues).mockRejectedValueOnce(new Error('offline'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Link a ticket' }));
    expect(await screen.findByText('Could not load tickets.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Link a ticket' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link a ticket' }));
    expect(await screen.findByText('Fix login redirect')).toBeInTheDocument();
  });

  describe('filled in by an agent', () => {
    const run = async (action: string, args: Record<string, unknown> = {}, confirm = false) => {
      // Not inside act(): it would hold every render back until the whole fill is done.
      const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      env.IS_REACT_ACT_ENVIRONMENT = false;
      try { return await runFormAction(action, args, confirm); } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
    };

    it('text, dropdowns and the field a choice brings up, in any order; nothing is made until Create', async () => {
      const { onCreate, onStartAgent } = mount();
      const r = await run('form.fill', { fields: { worktree: 'FD-412', Task: 'Fix login', agent: 'codex', project: 'api' } });
      expect(r.ok, r.text).toBe(true);
      expect(box()).toHaveValue('Fix login');
      expect(screen.getByRole('button', { name: 'Agent' })).toHaveTextContent('Codex');
      expect(screen.getByRole('button', { name: 'Project' })).toHaveTextContent('api');
      expect(screen.getByRole('button', { name: 'Worktree' })).toHaveTextContent('FD-412');
      expect(r.text).toMatch(/Ready to create/);
      expect(onCreate).not.toHaveBeenCalled();
      expect((await run('form.submit')).text).toMatch(/confirm:true/);
      expect(onCreate).not.toHaveBeenCalled();
      expect((await run('form.submit', { behalf: 'pass-1' }, true)).ok).toBe(true);
      expect(onCreate).toHaveBeenCalledWith('Fix login', ['local:/r1/a'], undefined);
      expect(onStartAgent).toHaveBeenCalledWith('/r1/a', 'codex', 'Fix login', 'pass-1');
    });

    it('a worktree whose branch holds a comma can be picked, in a list or alone', async () => {
      const { onCreate } = mount({ worktrees: [wt('/r1/x', 'r1', 'fix,parser'), wt('/r1/y', 'r1', 'fix-a'), wt('/r1/z', 'r1', 'parser')] });
      const r = await run('form.fill', { fields: { Task: 'T', 'Add worktrees': ['fix,parser', 'fix-a'] } });
      expect(r.ok, r.text).toBe(true);
      expect((await run('form.fill', { fields: { 'Add worktrees': 'fix,parser' } })).ok).toBe(true);
      await run('form.submit', {}, true);
      expect(onCreate).toHaveBeenCalledWith('T', ['local:/r1/x'], undefined);
    });

    it('two worktrees with one label are told apart; the bare label is refused, not guessed', async () => {
      const { onCreate } = mount({ seedPinIds: ['runner:x:/far'] });
      expect(await run('form.fill', { fields: { 'Add worktrees': 'FD-412' } })).toMatchObject({ ok: false, text: expect.stringMatching(/FD-412 \(r1\/a\), FD-412 \(r2\/b\)/) });
      expect((await run('form.fill', { fields: { Task: 'Both', 'Add worktrees': 'FD-412 (r2/b), feat/other' } })).ok).toBe(true);
      await run('form.submit', {}, true);
      expect(onCreate).toHaveBeenCalledWith('Both', ['runner:x:/far', 'local:/r2/b', 'local:/r2/c'], undefined);
    });

    it('what was submitted cannot be changed while it is being created', async () => {
      const { onStartAgent } = mount({ workspaceId: 'w' });
      await run('form.fill', { fields: { Task: 'Task A', Agent: 'codex', Project: 'api' } });
      await run('form.submit', {}, true);
      expect(await run('form.fill', { fields: { Task: 'Task B' } })).toMatchObject({ ok: false, text: expect.stringMatching(/already being created/) });
      expect(box()).toHaveValue('Task A');
      expect(onStartAgent).not.toHaveBeenCalled();
    });

    it('a wrong choice or field says what there is; submit says what is missing; cancel closes', async () => {
      const { onClose } = mount();
      expect(await run('form.fill', { fields: { Project: 'nope' } })).toMatchObject({ ok: false, text: expect.stringMatching(/no "nope".*api, web/s) });
      expect(await run('form.fill', { fields: { Colour: 'red' } })).toMatchObject({ ok: false, text: expect.stringMatching(/No field "Colour".*Task, Agent, Project/s) });
      expect(await run('form.submit', {}, true)).toEqual({ ok: false, text: "Can't create yet: it needs a task or a ticket" });
      expect((await run('form.cancel')).ok).toBe(true);
      expect(onClose).toHaveBeenCalled();
    });
  });
});
