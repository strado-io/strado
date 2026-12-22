import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentHook, ExtrasList } from '../../../apiSkills';

const list = vi.hoisted(() => vi.fn());
vi.mock('../../../apiSkills', () => ({ extrasApi: { list } }));
import { brief, HooksTab } from './HooksTab';

let n = 0;
const hook = (over: Partial<AgentHook> = {}): AgentHook => ({
  id: `h${n++}`, agent: 'claude', event: 'PreToolUse', when: 'Before a tool runs', command: 'npx lint', owner: 'you', file: '/Users/me/.claude/settings.json', ...over,
});
const extras = (hooks: AgentHook[], problems: string[] = []): ExtrasList => ({ hooks, plugins: [], problems });
const open = async (props: { host?: string; worktree?: string } = {}) => {
  const view = render(<HooksTab host="local" {...props} />);
  await act(async () => {});
  return view;
};
const moment = (name: string) => screen.getByRole('region', { name });
const failure = (code: string, message = 'raw') => Object.assign(new Error(message), { code });
beforeEach(() => { list.mockReset(); });

describe('HooksTab', () => {
  it('groups hooks by moment, saying whose they are and who added them', async () => {
    list.mockResolvedValue(extras([
      hook({ matcher: 'Write|Edit' }),
      hook({ agent: 'codex', event: 'Stop', when: 'When the agent finishes', command: 'node "/x/say.mjs" done', owner: 'plugin', from: 'warp' }),
    ]));
    await open({ worktree: '/w' });
    expect(list).toHaveBeenCalledWith({ host: 'local', worktree: '/w' });
    const before = within(moment('Before a tool runs'));
    expect(before.getAllByText('npx lint')).toHaveLength(2);
    expect(before.getByText('Only for Write, Edit')).toBeInTheDocument();
    expect(before.getByText('Your settings')).toBeInTheDocument();
    expect(before.getByText('~/.claude/settings.json')).toBeInTheDocument();
    const after = within(moment('When the agent finishes'));
    expect(after.getByText('Runs say.mjs')).toBeInTheDocument();
    expect(after.getByText('node "/x/say.mjs" done')).toBeInTheDocument();
    expect(after.getByText('Plugin: warp')).toBeInTheDocument();
    expect(screen.getByText(/Settings → Coding agents/)).toBeInTheDocument();
  });

  it('shows the same command once per moment', async () => {
    list.mockResolvedValue(extras([hook({ matcher: 'Bash' }), hook({ matcher: 'Read', file: '/w/.claude/settings.json' }), hook({ when: 'After a tool runs', event: 'PostToolUse' })]));
    await open();
    const before = within(moment('Before a tool runs'));
    expect(before.getAllByRole('listitem')).toHaveLength(1);
    expect(before.getByText('Only for Bash; Read')).toBeInTheDocument();
    expect(before.getByText('/w/.claude/settings.json')).toBeInTheDocument();
    expect(moment('After a tool runs')).toBeInTheDocument();
  });

  it('says nothing about limits when one of the copies has none', async () => {
    list.mockResolvedValue(extras([hook({ matcher: 'Bash' }), hook()]));
    await open();
    expect(screen.queryByText(/Only for/)).toBeNull();
  });

  it('filters by agent and by who added it', async () => {
    list.mockResolvedValue(extras([hook(), hook({ agent: 'codex', command: 'codex one' }), hook({ owner: 'strado', command: 'node "$STRADO_CLAUDE_HOOK"' })]));
    await open();
    expect(within(screen.getByLabelText('Agent')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any agent', 'Claude (2)', 'Codex (1)']);
    fireEvent.change(screen.getByLabelText('Added by'), { target: { value: 'strado' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('Tells Strado what the agent is doing')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Agent'), { target: { value: 'codex' } });
    expect(screen.getByText('No hooks match.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('explains hooks when there are none, and passes on what could not be read', async () => {
    list.mockResolvedValue(extras([], ["~/.codex/config.toml isn't valid TOML."]));
    await open();
    expect(screen.getByText(/A hook is a command an agent runs by itself/)).toBeInTheDocument();
    expect(within(moment('Worth knowing')).getByText("~/.codex/config.toml isn't valid TOML.")).toBeInTheDocument();
  });

  it('offers a retry after a failure', async () => {
    list.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(extras([hook()]));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the hooks. Strado isn’t answering. Try again.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(moment('Before a tool runs')).toBeInTheDocument();
  });

  it('says when the machine is offline, or runs an older Strado', async () => {
    list.mockRejectedValueOnce(failure('CLOUD_UNREACHABLE')).mockRejectedValueOnce(failure('VALIDATION', 'r1: Not Found'));
    const { rerender } = await open({ host: 'r1' });
    expect(screen.getByRole('alert')).toHaveTextContent('This machine is offline.');
    rerender(<HooksTab host="r2" />);
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('Update Strado on this machine to see its hooks.');
  });

  it('ignores an answer for a machine that is no longer picked', async () => {
    const answers: ((l: ExtrasList) => void)[] = [];
    list.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const { rerender } = await open();
    rerender(<HooksTab host="r1" />);
    await act(async () => { answers[0]!(extras([hook({ command: 'from here' })])); });
    expect(screen.getByRole('status')).toHaveTextContent('Loading hooks…');
    await act(async () => { answers[1]!(extras([hook({ command: 'from there' })])); });
    expect(screen.getAllByText('from there')).not.toHaveLength(0);
    expect(screen.queryByText('from here')).toBeNull();
  });
});

describe('brief', () => {
  it('names the only script, else shows the command on one line', () => {
    expect(brief(hook({ command: '[ -x "$H/notify.sh" ] && "$H/notify.sh" || true' }))).toBe('Runs notify.sh');
    expect(brief(hook({ command: 'a.sh &&\n  b.py' }))).toBe('a.sh && b.py');
    expect(brief(hook({ command: '"/Users/me/Library/Application Support/Kit/gk" ai hook' }))).toBe('gk ai hook');
  });
});
