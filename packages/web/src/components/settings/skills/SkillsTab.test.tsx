import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Skill, SkillAgentUse, SkillDetail, SkillsList } from '../../../apiSkills';

const m = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), create: vi.fn(), save: vi.fn(), use: vi.fn(), remove: vi.fn() }));
vi.mock('../../../apiSkills', () => ({ skillsApi: m }));

import { SkillsTab } from './SkillsTab';
import { clearSkillDrafts } from './skillUi';
import { fillForm, openForm, runFormAction } from '../../../lib/openForm';

const AGENTS: SkillsList['agents'] = [
  { id: 'claude', label: 'Claude', installed: true },
  { id: 'codex', label: 'Codex', installed: true },
  { id: 'opencode', label: 'OpenCode', installed: true },
  { id: 'pi', label: 'Pi', installed: false },
];
const uses = (over: Partial<Record<SkillAgentUse['id'], Partial<SkillAgentUse>>> = {}): SkillAgentUse[] =>
  AGENTS.map((a) => ({ id: a.id, on: false, ...over[a.id] }));
const skill = (over: Partial<Skill> & { name: string }): Skill => ({
  id: over.name, description: `About ${over.name}`, source: 'personal', dir: `/home/me/skills/${over.name}`, agents: uses(), editable: true, ...over,
});
const notes = skill({
  name: 'release-notes', description: 'Turn commits into release notes',
  agents: uses({ claude: { on: true, invoke: '/release-notes' }, codex: { on: true }, opencode: { on: true, fixed: 'OpenCode also reads Claude’s folder' } }),
});
const deploy = skill({ name: 'deploy', source: 'project', from: 'shop', agents: uses({ claude: { on: true } }) });
const review = skill({ name: 'a-review', source: 'plugin', from: 'superpowers', editable: false, locked: 'It belongs to the superpowers plugin.', agents: uses({ claude: { on: true, fixed: 'Comes with a plugin' } }) });
const pdf = skill({ name: 'pdf', source: 'builtin', editable: false, locked: 'Comes with Codex.', agents: uses({ codex: { on: true, fixed: 'Built into Codex' } }) });
const detail = (s: Skill, over: Partial<SkillDetail> = {}): SkillDetail => ({ skill: s, text: `# ${s.name}\n`, rev: 'r1', files: ['SKILL.md', 'scripts/run.sh'], ...over });
const failure = (code: string, message = 'raw server words') => Object.assign(new Error(message), { code });
function later<T>() {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

const writeText = vi.fn();
beforeEach(() => {
  clearSkillDrafts();
  for (const f of Object.values(m)) f.mockReset();
  m.list.mockResolvedValue({ agents: AGENTS, skills: [review, pdf, deploy, notes] });
  m.read.mockImplementation(async (id: string) => detail([notes, deploy, review, pdf].find((s) => s.id === id)!));
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const type = (el: HTMLElement, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const rows = () => screen.getAllByRole('listitem').map((li) => within(li).getByTestId('skill-name').textContent);
async function show(props: { host: string; worktree?: string } = { host: 'local' }) {
  const r = render(<SkillsTab {...props} />);
  await act(async () => {});
  return r;
}
const unfold = () => click(button(/^Came with/));
async function open(name: RegExp = /release-notes/) {
  const r = await show();
  if (/a-review|pdf/.test(name.source)) await unfold();
  await click(button(name));
  return r;
}
const editor = () => screen.getByRole('textbox', { name: 'SKILL.md' }) as HTMLTextAreaElement;

describe('the list', () => {
  it('puts the person’s own first, and says where each came from and who has it', async () => {
    await show();
    expect(rows()).toEqual(['release-notes', 'deploy']);
    const own = within(screen.getByRole('region', { name: 'Yours' }));
    expect(own.getByText(/^Project: shop\. /)).toBeInTheDocument();
    const on = within(own.getAllByRole('listitem')[0]!).getAllByRole('switch').filter((x) => x.getAttribute('aria-checked') === 'true');
    expect(on.map((x) => x.getAttribute('aria-label'))).toEqual(['release-notes in Claude', 'release-notes in Codex', 'release-notes in OpenCode']);
    await unfold();
    expect(rows()).toEqual(['release-notes', 'deploy', 'a-review', 'pdf']);
    expect(screen.getByText(/^Plugin: superpowers\. /)).toBeInTheDocument();
    expect(screen.getByText(/^Built in\. /)).toBeInTheDocument();
  });

  it('searches name and description everywhere, shows one agent’s, and clears', async () => {
    await show();
    await type(screen.getByRole('searchbox'), 'NOTES commits');
    expect(rows()).toEqual(['release-notes']);
    await type(screen.getByRole('searchbox'), 'pdf');
    expect(rows()).toEqual(['pdf']);
    await type(screen.getByRole('searchbox'), '');
    await click(button('Codex, 2'));
    await unfold();
    expect(rows()).toEqual(['release-notes', 'pdf']);
    await type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No skills match.')).toBeInTheDocument();
    await click(button('Show all'));
    expect(rows()).toEqual(['release-notes', 'deploy']);
  });

  it('never offers an agent that is not installed', async () => {
    await show();
    expect(button('Claude, 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pi/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /in Pi/ })).toBeNull();
  });

  it('turns one on or off from the list, and says why a fixed one can’t be', async () => {
    m.use.mockResolvedValueOnce({ skill: { ...deploy, agents: uses({ claude: { on: true }, codex: { on: true } }) } }).mockRejectedValueOnce(failure('VALIDATION', 'Codex said no'));
    await show();
    m.list.mockReturnValue(new Promise(() => {}));
    await click(screen.getByRole('switch', { name: 'deploy in Codex' }));
    expect(m.use).toHaveBeenCalledWith('deploy', 'codex', true, { host: 'local', worktree: undefined });
    expect(screen.getByRole('switch', { name: 'deploy in Codex' })).toHaveAttribute('aria-checked', 'true');
    await click(screen.getByRole('switch', { name: 'deploy in Codex' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Codex said no');
    await click(screen.getByRole('switch', { name: 'release-notes in OpenCode' }));
    expect(m.use).toHaveBeenCalledTimes(2);
    expect(screen.getByText('OpenCode also reads Claude’s folder')).toBeInTheDocument();
  });

  it('shows a problem on the row', async () => {
    m.list.mockResolvedValue({ agents: AGENTS, skills: [skill({ name: 'broken', problem: 'SKILL.md is missing.' })] });
    await show();
    expect(screen.getByText('SKILL.md is missing.')).toBeInTheDocument();
  });

  it('loading, then empty', async () => {
    const l = later<SkillsList>();
    m.list.mockReturnValue(l.promise);
    await show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    await act(async () => l.resolve({ agents: AGENTS, skills: [] }));
    expect(screen.getByText(/Teach your agents/)).toBeInTheDocument();
    expect(button('Add skill')).toBeEnabled();
  });

  it('a failed load can be retried; an offline machine says so', async () => {
    m.list.mockRejectedValueOnce(failure('CLOUD_UNREACHABLE'));
    await show({ host: 'r1' });
    expect(screen.getByRole('alert')).toHaveTextContent('This machine is offline');
    m.list.mockRejectedValueOnce(failure('SHELL_FAILED'));
    await click(button('Retry'));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the skills');
    await click(button('Retry'));
    expect(rows()).toHaveLength(2);
  });

  it('ignores the answer for a machine that is no longer picked', async () => {
    const slow = later<SkillsList>();
    m.list.mockReturnValueOnce(slow.promise);
    const { rerender } = await show();
    m.list.mockResolvedValueOnce({ agents: AGENTS, skills: [deploy] });
    rerender(<SkillsTab host="r1" />);
    await act(async () => {});
    expect(m.list).toHaveBeenLastCalledWith({ host: 'r1', worktree: undefined });
    await act(async () => slow.resolve({ agents: AGENTS, skills: [notes] }));
    expect(rows()).toEqual(['deploy']);
  });

  it('says so when no agent is installed, and offers no New skill', async () => {
    m.list.mockResolvedValue({ agents: AGENTS.map((a) => ({ ...a, installed: false })), skills: [] });
    await show();
    expect(screen.getByText(/No coding agents/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add skill' })).toBeNull();
  });
});

describe('one skill', () => {
  it('shows it all, moves focus in, and gives it back', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'release-notes' })).toHaveFocus();
    expect(screen.getByText('Turn commits into release notes')).toBeInTheDocument();
    expect(screen.getByText('/home/me/skills/release-notes')).toBeInTheDocument();
    expect(screen.getByText('scripts/run.sh')).toBeInTheDocument();
    expect(editor().value).toBe('# release-notes\n');
    await click(button('All skills'));
    expect(button(/release-notes/)).toHaveFocus();
  });

  it('says how each agent runs it, with Copy', async () => {
    await open();
    await click(button('Copy /release-notes for Claude'));
    expect(writeText).toHaveBeenCalledWith('/release-notes');
    expect(screen.getByText('Copied')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Codex' })).getByText(/by itself/)).toBeInTheDocument();
    const pi = within(screen.getByRole('group', { name: 'Pi' }));
    expect(pi.getByText('Not installed')).toBeInTheDocument();
    expect(pi.queryByRole('switch')).toBeNull();
  });

  it('says when copying didn’t work', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await open();
    await click(button('Copy /release-notes for Claude'));
    expect(screen.getByText('Couldn’t copy')).toBeInTheDocument();
  });

  it('a locked one can be read, not changed, and says why', async () => {
    await open(/a-review/);
    expect(screen.getByText('It belongs to the superpowers plugin.')).toBeInTheDocument();
    expect(editor()).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove skill' })).toBeNull();
  });

  it('turns an agent on; a fixed one is disabled with its reason in view', async () => {
    await open();
    const oc = screen.getByRole('switch', { name: 'Use in OpenCode' });
    expect(oc).toBeDisabled();
    expect(oc).toHaveAccessibleDescription('OpenCode also reads Claude’s folder');
    const l = later<{ skill: Skill }>();
    m.use.mockReturnValue(l.promise);
    const codex = () => screen.getByRole('switch', { name: 'Use in Codex' });
    await click(codex());
    expect(m.use).toHaveBeenCalledWith('release-notes', 'codex', false, { host: 'local', worktree: undefined });
    expect(codex()).toHaveAttribute('aria-disabled', 'true');
    await click(codex());
    expect(m.use).toHaveBeenCalledTimes(1);
    // The folder moved, so its id did too: later calls use the new one.
    await act(async () => l.resolve({ skill: { ...notes, id: 'moved', agents: uses({ claude: { on: true } }) } }));
    expect(codex()).toHaveAttribute('aria-checked', 'false');
    m.use.mockResolvedValue({ skill: notes });
    await click(codex());
    expect(m.use).toHaveBeenLastCalledWith('moved', 'codex', true, expect.anything());
  });

  it('shows a failed switch beside it', async () => {
    m.use.mockRejectedValue(failure('VALIDATION', 'Codex has another skill with this name'));
    await open();
    await click(screen.getByRole('switch', { name: 'Use in Codex' }));
    expect(within(screen.getByRole('group', { name: 'Codex' })).getByRole('alert')).toHaveTextContent('Codex has another skill with this name');
    expect(screen.getByRole('switch', { name: 'Use in Codex' })).toHaveAttribute('aria-checked', 'true');
  });

  it('a failed read can be retried', async () => {
    m.read.mockRejectedValueOnce(failure('NOT_FOUND', 'SKILL.md is missing'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('SKILL.md is missing');
    await click(button('Retry'));
    expect(editor()).toBeInTheDocument();
  });

  it('ignores a read for a skill that was left', async () => {
    const slow = later<SkillDetail>();
    m.read.mockReturnValueOnce(slow.promise);
    await open();
    await click(button('All skills'));
    await click(button(/deploy/));
    await act(async () => slow.resolve(detail(notes)));
    expect(editor().value).toBe('# deploy\n');
  });
});

describe('editing', () => {
  it('saves, sending the revision it read', async () => {
    await open();
    expect(button('Save')).toBeDisabled();
    await type(editor(), 'new');
    m.save.mockResolvedValue(detail({ ...notes, description: 'Fresh words' }, { text: 'new', rev: 'r2' }));
    await click(button('Save'));
    expect(m.save).toHaveBeenCalledWith('release-notes', { text: 'new', rev: 'r1' }, { host: 'local', worktree: undefined });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('Fresh words')).toBeInTheDocument();
    await type(editor(), 'newer');
    await click(button('Save'));
    expect(m.save).toHaveBeenLastCalledWith('release-notes', { text: 'newer', rev: 'r2' }, expect.anything());
  });

  it('keeps what was typed while a save was on its way', async () => {
    await open();
    await type(editor(), 'one');
    const l = later<SkillDetail>();
    m.save.mockReturnValue(l.promise);
    await click(button('Save'));
    await type(editor(), 'one two');
    await act(async () => l.resolve(detail(notes, { text: 'one', rev: 'r2' })));
    expect(editor().value).toBe('one two');
    expect(button('Save')).toBeEnabled();
  });

  it('refused because the file changed: keeps the text, reloads on request, and can put the text back', async () => {
    await open();
    await type(editor(), 'mine');
    m.save.mockRejectedValueOnce(failure('CONFLICT'));
    await click(button('Save'));
    expect(screen.getByRole('alert')).toHaveTextContent('changed since you opened it');
    expect(editor().value).toBe('mine');
    m.read.mockResolvedValue(detail(notes, { text: 'theirs', rev: 'r9' }));
    await click(button('Reload the file'));
    expect(editor().value).toBe('theirs');
    await click(button('Put my text back'));
    expect(editor().value).toBe('mine');
    m.save.mockResolvedValue(detail(notes, { text: 'mine', rev: 'r10' }));
    await click(button('Save'));
    expect(m.save).toHaveBeenLastCalledWith('release-notes', { text: 'mine', rev: 'r9' }, expect.anything());
  });

  it('saving the reloaded file keeps the text that was set aside', async () => {
    await open();
    await type(editor(), 'mine');
    m.save.mockRejectedValueOnce(failure('CONFLICT'));
    await click(button('Save'));
    m.read.mockResolvedValue(detail(notes, { text: 'theirs', rev: 'r9' }));
    await click(button('Reload the file'));
    await type(editor(), 'theirs, fixed');
    m.save.mockResolvedValue(detail(notes, { text: 'theirs, fixed', rev: 'r10' }));
    await click(button('Save'));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    await click(button('Put my text back'));
    expect(editor().value).toBe('mine');
  });

  it('says when the other machine runs an older Strado', async () => {
    m.list.mockRejectedValue(failure('NOT_FOUND', 'r1: route not found'));
    await show({ host: 'r1' });
    expect(screen.getByRole('alert')).toHaveTextContent('Update Strado on this machine to see its skills.');
  });

  it('another failed save keeps the text too', async () => {
    await open();
    await type(editor(), 'mine');
    m.save.mockRejectedValue(failure('VALIDATION', 'It needs a description.'));
    await click(button('Save'));
    expect(screen.getByRole('alert')).toHaveTextContent('It needs a description.');
    expect(editor().value).toBe('mine');
  });

  it('warns before leaving with unsaved changes', async () => {
    await open();
    await type(editor(), 'mine');
    await click(button('All skills'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('unsaved changes');
    expect(button('Keep editing')).toHaveFocus();
    await click(button('Keep editing'));
    expect(editor().value).toBe('mine');
    await click(button('All skills'));
    await click(button('Discard changes'));
    await click(button(/release-notes/));
    expect(editor().value).toBe('# release-notes\n');
  });

  it('switching machine leaves unsaved work open, still saving where it came from', async () => {
    const { rerender } = await open();
    await type(editor(), 'mine');
    rerender(<SkillsTab host="r1" />);
    await act(async () => {});
    expect(editor().value).toBe('mine');
    expect(screen.getByText(/the machine or project you had open before/)).toBeInTheDocument();
    m.save.mockResolvedValue(detail(notes, { text: 'mine' }));
    await click(button('Save'));
    expect(m.save).toHaveBeenCalledWith('release-notes', expect.anything(), { host: 'local', worktree: undefined });
  });

  it('switching machine with nothing unsaved goes back to the list', async () => {
    const { rerender } = await open();
    rerender(<SkillsTab host="r1" />);
    await act(async () => {});
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('unsaved text survives Settings closing, and a file changed meanwhile is noticed', async () => {
    const { unmount } = await open();
    await type(editor(), 'mine');
    unmount();
    m.read.mockResolvedValue(detail(notes, { text: 'theirs', rev: 'r5' }));
    await show();
    expect(button(/release-notes/)).toHaveTextContent('Unsaved changes');
    await click(button(/release-notes/));
    expect(editor().value).toBe('mine');
    expect(screen.getByRole('alert')).toHaveTextContent('changed since you opened it');
  });
});

describe('removing', () => {
  it('asks first, naming who loses it, then shows the backup', async () => {
    await open();
    await click(button('Remove skill'));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Claude, Codex and OpenCode will no longer have it');
    expect(ask).toHaveTextContent('backup');
    await click(button('Keep it'));
    expect(button('Remove skill')).toHaveFocus();
    await click(button('Remove skill'));
    m.remove.mockResolvedValue({ backup: '/home/me/.strado/backups/release-notes' });
    m.list.mockResolvedValue({ agents: AGENTS, skills: [review, pdf, deploy] });
    await click(button('Remove'));
    expect(m.remove).toHaveBeenCalledWith('release-notes', { host: 'local', worktree: undefined });
    expect(rows()).toEqual(['deploy']);
    expect(screen.getByText('/home/me/.strado/backups/release-notes')).toBeInTheDocument();
  });

  it('a failure stays by the button', async () => {
    await open();
    await click(button('Remove skill'));
    m.remove.mockRejectedValue(failure('SHELL_FAILED', 'The folder is read-only'));
    await click(button('Remove'));
    expect(within(screen.getByRole('alertdialog')).getByRole('alert')).toHaveTextContent('The folder is read-only');
  });
});

describe('Escape', () => {
  it('backs out one step at a time, and only then reaches Settings', async () => {
    const settings = vi.fn((e: KeyboardEvent) => e.key);
    window.addEventListener('keydown', settings);
    const esc = (el: Element | Window = document.activeElement ?? document.body) => act(async () => { fireEvent.keyDown(el, { key: 'Escape' }); });
    await open();
    await click(button('Remove skill'));
    await esc();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await type(editor(), 'mine');
    await esc();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('unsaved changes');
    await esc();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await esc();
    await click(button('Discard changes'));
    expect(settings).not.toHaveBeenCalled();
    await click(button(/release-notes/));
    await esc(window);
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
    expect(settings).not.toHaveBeenCalled();
    await esc();
    expect(settings).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', settings);
  });

  it('leaves the command box over Settings its own Escape', async () => {
    render(<><div role="dialog"><SkillsTab host="local" /></div><input aria-label="Command box" /></>);
    await act(async () => {});
    await click(button(/release-notes/));
    await act(async () => { fireEvent.keyDown(screen.getByLabelText('Command box'), { key: 'Escape' }); });
    expect(editor()).toBeInTheDocument();
  });
});

describe('New skill', () => {
  const start = async (props?: { host: string; worktree?: string }) => { await show(props); await click(button('Add skill')); };
  const field = (name: string) => screen.getByRole('textbox', { name });
  const fill = async () => {
    await type(field('Name'), 'changelog');
    await type(field('When to use it'), 'When I ask for a changelog');
    await type(field('Instructions'), 'List the changes.');
  };

  it('checks the name as it is typed', async () => {
    await start();
    expect(field('Name')).toHaveFocus();
    await type(field('Name'), 'My Skill');
    expect(field('Name')).toHaveAccessibleDescription(/lowercase letters, digits and hyphens/i);
    expect(field('Name')).toHaveAttribute('aria-invalid', 'true');
    await type(field('Name'), 'release-notes');
    expect(field('Name')).toHaveAccessibleDescription(/already have/);
    await type(field('Name'), 'my-');
    expect(field('Name')).not.toHaveAttribute('aria-invalid', 'true');
    expect(button('Create')).toBeDisabled();
  });

  it('creates it for the ticked agents, and opens it', async () => {
    await start();
    expect(screen.queryByRole('checkbox', { name: /Pi/ })).toBeNull();
    await fill();
    await click(screen.getByRole('checkbox', { name: 'OpenCode' }));
    const made = skill({ name: 'changelog', agents: uses({ claude: { on: true, invoke: '/changelog' } }) });
    m.create.mockResolvedValue({ skill: made });
    m.read.mockResolvedValue(detail(made));
    await click(button('Create'));
    expect(m.create).toHaveBeenCalledWith({ name: 'changelog', description: 'When I ask for a changelog', instructions: 'List the changes.', agents: ['claude', 'codex'] }, 'local');
    expect(screen.getByRole('heading', { name: 'changelog' })).toHaveFocus();
    expect(screen.getByText('Skill created.')).toBeInTheDocument();
  });

  it('with a project picked, asks where it goes', async () => {
    await start({ host: 'local', worktree: '/w/shop' });
    await fill();
    await type(screen.getByLabelText('Where'), 'project');
    m.create.mockResolvedValue({ skill: deploy });
    await click(button('Create'));
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ worktree: '/w/shop' }), 'local');
  });

  it('keeps everything when it fails', async () => {
    await start();
    await fill();
    m.create.mockRejectedValue(failure('CONFLICT', 'There is already a changelog folder'));
    await click(button('Create'));
    expect(screen.getByRole('alert')).toHaveTextContent('There is already a changelog folder');
    expect(field('Instructions')).toHaveValue('List the changes.');
  });

  it('warns before throwing away what was typed', async () => {
    await start();
    await click(button('Cancel'));
    expect(button('Add skill')).toHaveFocus();
    await click(button('Add skill'));
    await fill();
    await click(button('Cancel'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await click(button('Discard changes'));
    await click(button('Add skill'));
    expect(field('Name')).toHaveValue('');
  });

  it('an agent can fill it and send it', async () => {
    await start({ host: 'local', worktree: '/w/shop' });
    expect(openForm()!.fields.map((f) => f.name)).toEqual(['Name', 'When to use it', 'Instructions', 'Agents', 'Where']);
    expect(openForm()!.blocked).toBe('it needs a name');
    let problem: string | null = 'unset';
    await act(async () => { problem = await fillForm({ Name: 'changelog', 'When to use it': 'Changelogs', Instructions: 'Do it', Agents: 'Codex', Where: 'Only in shop' }); });
    expect(problem).toBeNull();
    m.create.mockResolvedValue({ skill: deploy });
    await act(async () => { await runFormAction('form.submit', {}, true); });
    expect(m.create).toHaveBeenCalledWith({ name: 'changelog', description: 'Changelogs', instructions: 'Do it', agents: ['codex'], worktree: '/w/shop' }, 'local');
    await waitFor(() => expect(openForm()).toBeNull());
  });
});
