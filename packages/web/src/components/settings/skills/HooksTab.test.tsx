import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentHook, ExtrasList } from '../../../apiSkills';

const { list, ...api } = vi.hoisted(() => ({ list: vi.fn(), addHook: vi.fn(), editHook: vi.fn(), removeHook: vi.fn() }));
vi.mock('../../../apiSkills', () => ({ extrasApi: { list, ...api } }));
import { brief, HooksTab } from './HooksTab';
import { RECIPES } from './hookMoments';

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
beforeEach(() => { for (const f of [list, ...Object.values(api)]) f.mockReset(); });
const MOMENTS: ExtrasList['moments'] = { 'before-tool': ['claude', 'codex', 'opencode'], finish: ['claude', 'codex', 'opencode', 'pi'] };
const mine = (over: Partial<AgentHook> = {}) => hook({ moment: 'finish', event: 'Stop', when: 'When the agent finishes', tools: undefined, editable: true, command: 'npm test', ...over });
const managed = (hooks: AgentHook[]) => ({ ...extras(hooks), moments: MOMENTS });
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const toggle = (name: string) => screen.getByRole('switch', { name });
const did = (...agents: string[]) => ({ results: agents.map((agent) => ({ agent, ok: true })) });

describe('HooksTab', () => {
  it('shows a chat from start to end, with what runs at each point', async () => {
    list.mockResolvedValue(managed([
      mine(), mine({ agent: 'codex' }),
      hook({ event: 'SubagentStop', when: 'When a helper agent finishes', command: 'node "/x/say.mjs" done', owner: 'plugin', from: 'warp' }),
    ]));
    await open({ worktree: '/w' });
    expect(list).toHaveBeenCalledWith({ host: 'local', worktree: '/w' });
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Before each action', 'When it finishes', 'When a helper agent finishes', 'From plugins and Strado']);
    const finish = within(moment('When it finishes'));
    expect(finish.getAllByRole('listitem')).toHaveLength(1);
    expect(['Claude', 'Codex', 'OpenCode', 'Pi'].map((a) => toggle(`npm test in ${a}`).getAttribute('aria-checked'))).toEqual(['true', 'true', 'false', 'false']);
    expect(screen.queryByText('Runs say.mjs')).toBeNull();
    await click(button(/^From plugins/));
    expect(screen.getByText('warp')).toBeInTheDocument();
    await click(toggle('Runs say.mjs in Claude'));
    expect(screen.getByText(/Turn the plugin off instead/)).toBeInTheDocument();
  });

  it('gives it to another agent, and takes it from one', async () => {
    const [a, b] = [mine(), mine({ agent: 'codex' })];
    list.mockResolvedValue(managed([a, b]));
    api.addHook.mockResolvedValue({ results: [{ agent: 'pi', ok: true, note: 'Restart Pi.' }] });
    api.removeHook.mockResolvedValue({ results: [{ agent: 'codex', ok: false, error: 'It is locked.' }] });
    await open();
    await click(toggle('npm test in Pi'));
    expect(api.addHook).toHaveBeenCalledWith({ moment: 'finish', agents: ['pi'], command: 'npm test' }, 'local');
    expect(screen.getByText('Restart Pi.')).toBeInTheDocument();
    await click(toggle('npm test in Codex'));
    expect(api.removeHook).toHaveBeenCalledWith(b.id, 'local');
    expect(screen.getByRole('alert')).toHaveTextContent('Codex: It is locked.');
  });

  it('copies one with a hidden part by its id, and never offers to change it', async () => {
    const h = mine({ command: 'curl -H "key: ••••"', masked: true });
    list.mockResolvedValue(managed([h]));
    api.addHook.mockResolvedValue(did('codex'));
    await open();
    await click(toggle(`${h.command} in Codex`));
    expect(api.addHook).toHaveBeenCalledWith({ moment: 'finish', agents: ['codex'], copy: h.id }, 'local');
    await click(button(/^curl/));
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('does not give a hook to another agent when its own limit would be lost', async () => {
    list.mockResolvedValue(managed([mine({ moment: 'before-tool', event: 'PreToolUse', matcher: 'WebFetch' })]));
    await open();
    await click(toggle('npm test in Codex'));
    expect(api.addHook).not.toHaveBeenCalled();
    expect(screen.getByText(/It is only for WebFetch in Claude/)).toBeInTheDocument();
    expect(toggle('npm test in Claude')).not.toHaveAttribute('aria-disabled');
  });

  it('asks before the last agent loses it', async () => {
    const h = mine();
    list.mockResolvedValue(managed([h]));
    api.removeHook.mockResolvedValue(did('claude'));
    await open();
    await click(toggle('npm test in Claude'));
    expect(api.removeHook).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('It stops running in Claude.');
    await click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    expect(api.removeHook).toHaveBeenCalledWith(h.id, 'local');
  });

  it('adds a ready-made one at the moment picked', async () => {
    list.mockResolvedValue(managed([]));
    api.addHook.mockResolvedValue(did('claude', 'codex', 'opencode'));
    await open();
    await click(button('Add a hook: before each action'));
    await click(button(/^Stop “rm -rf”/));
    await click(screen.getByRole('checkbox', { name: 'Codex' }));
    await click(button('Add hook'));
    expect(api.addHook).toHaveBeenCalledWith({ moment: 'before-tool', tools: 'shell', agents: ['claude', 'opencode'], command: expect.stringContaining('exit 2') }, 'local');
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('adds the person’s own command, and stays with the reason when that fails', async () => {
    list.mockResolvedValue(managed([]));
    api.addHook.mockResolvedValue({ results: [{ agent: 'claude', ok: false, error: 'settings.json has a mistake.' }] });
    await open();
    await click(button('Add hook'));
    await click(button(/^Run my own command/));
    expect(button('Add hook')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: ' make lint ' } });
    await click(button('Add hook'));
    expect(api.addHook.mock.calls[0]![0]).toEqual({ moment: 'finish', command: 'make lint', agents: ['claude', 'codex', 'opencode', 'pi'] });
    expect(screen.getByRole('alert')).toHaveTextContent('Claude: settings.json has a mistake.');
  });

  it('changes it in every agent that has it', async () => {
    const [a, b] = [mine(), mine({ agent: 'codex' })];
    list.mockResolvedValue(managed([a, b]));
    api.editHook.mockResolvedValue(did('claude'));
    await open();
    await click(button(/^npm test/));
    await click(button('Change'));
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'npm run lint' } });
    await click(button('Save'));
    expect(api.editHook.mock.calls.map((c) => c.slice(0, 2))).toEqual([[a.id, { command: 'npm run lint' }], [b.id, { command: 'npm run lint' }]]);
  });

  it('shows what a hook is limited to, unless one copy has no limit', async () => {
    list.mockResolvedValue(extras([hook({ matcher: 'Write|Edit' }), hook({ command: 'b', matcher: 'Bash' }), hook({ command: 'b' })]));
    await open();
    expect(screen.getAllByText(/Only for/).map((e) => e.textContent)).toEqual(['Yours. Only for Write, Edit']);
  });

  it('explains hooks when there are none, and passes on what could not be read', async () => {
    list.mockResolvedValue(extras([], ["~/.codex/config.toml isn't valid TOML."]));
    await open();
    expect(screen.getByText(/A hook is a command that runs by itself/)).toBeInTheDocument();
    await click(button(/^Note/));
    expect(screen.getByText("~/.codex/config.toml isn't valid TOML.")).toBeInTheDocument();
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
    expect(brief(hook({ command: RECIPES[0]!.command }))).toBe('Play a sound');
    expect(brief(hook({ command: 'a.sh &&\n  b.py' }))).toBe('a.sh && b.py');
    expect(brief(hook({ command: '"/Users/me/Library/Application Support/Kit/gk" ai hook' }))).toBe('gk ai hook');
  });
});
