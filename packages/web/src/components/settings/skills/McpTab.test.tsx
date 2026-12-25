import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpAgentUse, McpList, McpServer, McpSettings } from '../../../apiMcp';

const m = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), edit: vi.fn(), use: vi.fn(), remove: vi.fn() }));
vi.mock('../../../apiMcp', () => ({ mcpApi: m }));

import { McpTab } from './McpTab';
import { openForm, runFormAction } from '../../../lib/openForm';

const AGENTS: McpList['agents'] = [
  { id: 'claude', label: 'Claude', installed: true, file: '~/.claude.json' }, { id: 'codex', label: 'Codex', installed: true, file: '~/.codex/config.toml' },
  { id: 'opencode', label: 'OpenCode', installed: true, file: '~/o' }, { id: 'pi', label: 'Pi', installed: false, file: '~/p' }];
const npx: McpSettings = { kind: 'local', command: { text: 'npx' }, args: [{ text: 'docs-mcp' }], env: [{ name: 'API_KEY' }] };
const web: McpSettings = { kind: 'remote', transport: 'http', url: { text: 'https://web.example' }, headers: [] };
const uses = (over: Partial<Record<McpAgentUse['id'], Partial<McpAgentUse>>>): McpAgentUse[] => AGENTS.map((a) => ({ id: a.id, state: 'absent' as const, ...over[a.id] }));
const docs: McpServer = { id: 'yours:docs', name: 'docs', source: 'yours', agents: uses({ claude: { state: 'on', settings: npx, rev: 'r1' }, codex: { state: 'off', settings: npx, rev: 'r2' } }) };
const mixed: McpServer = { id: 'yours:mixed', name: 'mixed', source: 'yours', agents: uses({ claude: { state: 'on', settings: web, rev: 'm1' }, codex: { state: 'on', settings: npx, rev: 'm2', different: true, extras: ['timeout'] } }) };
const plug: McpServer = { id: 'plugin:x', name: 'plug', source: 'plugin', from: 'figma', locked: 'It comes with the figma plugin.', agents: uses({ codex: { state: 'on', settings: web, fixed: 'It comes with the figma plugin.' } }) };
const all = (servers: McpServer[], over: Partial<McpList> = {}): McpList => ({ agents: AGENTS, servers, problems: [], ...over });
const ok = (...ids: string[]) => ({ results: ids.map((agent) => ({ agent, ok: true })) });
const failure = (code: string, message = 'words') => Object.assign(new Error(message), { code });

beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.list.mockResolvedValue(all([docs, mixed, plug])); });
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const type = (label: string | RegExp, value: string) => act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const toggle = (name: string) => screen.getByRole('switch', { name });
const row = (name: string) => screen.getAllByRole('listitem').find((li) => li.querySelector('[data-testid="mcp-name"]')?.textContent === name)!;
async function show(props: { host: string; worktree?: string } = { host: 'local' }) { const r = render(<McpTab {...props} />); await act(async () => {}); return r; }
const unfold = () => click(button(/^Came with/));
const escape = () => act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });

describe('the list', () => {
  it('says what each server does, who has it and where it came from', async () => {
    await show();
    expect(within(row('docs')).getByText('Runs docs-mcp')).toBeTruthy();
    await unfold();
    expect(within(row('plug')).getByText(/^Plugin: figma\. web\.example$/)).toBeTruthy();
    expect(toggle('docs in Claude').getAttribute('aria-checked')).toBe('true');
    expect(toggle('docs in Codex').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('switch', { name: 'docs in Pi' })).toBeNull();
    await click(toggle('plug in Codex'));
    expect(m.use).not.toHaveBeenCalled();
    expect(within(row('plug')).getByText('It comes with the figma plugin.')).toBeTruthy();
    await type('Search servers', 'web.example figma');
    expect(screen.getAllByTestId('mcp-name').map((e) => e.textContent)).toEqual(['plug']);
    await type('Search servers', 'zzz');
    expect(screen.getByText(/No servers match/)).toBeTruthy();
  });
  it('shows failures with Retry, a machine that is offline, a broken file and an empty list', async () => {
    m.list.mockRejectedValueOnce(failure('X', 'It broke.'));
    const r = await show();
    expect(screen.getByRole('alert').textContent).toContain('It broke.');
    m.list.mockResolvedValue(all([], { agents: AGENTS.map((a) => (a.id === 'codex' ? { ...a, problem: '~/.codex/config.toml has a mistake on line 3.' } : a)) }));
    await click(button('Retry'));
    expect(screen.getByText(/mistake on line 3/)).toBeTruthy();
    expect(screen.getByText(/Connect your agents to the apps/)).toBeTruthy();
    m.list.mockRejectedValue(failure('CLOUD_UNREACHABLE'));
    await act(async () => { r.rerender(<McpTab host="r1" />); });
    expect(screen.getByRole('alert').textContent).toMatch(/offline/);
  });
  it.each(['r1: route not found', 'r1: Not Found'])('says when the other machine runs an older Strado (%s)', async (message) => {
    m.list.mockRejectedValue(failure('NOT_FOUND', message));
    await show({ host: 'r1' });
    expect(screen.getByRole('alert').textContent).toContain('Update Strado on this machine to see its servers.');
  });
  it('ignores an answer for the machine that was open before', async () => {
    let late!: (v: McpList) => void;
    m.list.mockReturnValueOnce(new Promise((r) => { late = r; }));
    const r = await show();
    expect(screen.getByText('Loading servers…')).toBeTruthy();
    m.list.mockResolvedValue(all([mixed]));
    await act(async () => { r.rerender(<McpTab host="r1" />); });
    await act(async () => { late(all([docs])); });
    expect(screen.getAllByTestId('mcp-name').map((e) => e.textContent)).toEqual(['mixed']);
  });
});

describe('switches', () => {
  it('turns one agent off, and shows a failure beside it', async () => {
    m.use.mockResolvedValueOnce(ok('claude')).mockResolvedValueOnce({ results: [{ agent: 'opencode', ok: false, error: 'OpenCode said no.' }] });
    await show();
    await click(toggle('docs in Claude'));
    expect(m.use).toHaveBeenLastCalledWith('docs', 'claude', false, undefined, 'local');
    expect(m.list).toHaveBeenCalledTimes(2);
    await click(toggle('docs in OpenCode'));
    expect(m.use).toHaveBeenLastCalledWith('docs', 'opencode', true, 'claude', 'local');
    expect(within(row('docs')).getByRole('alert').textContent).toBe('OpenCode: OpenCode said no.');
  });
  it('asks which settings to copy when they differ, and Escape closes only that', async () => {
    m.use.mockResolvedValue(ok('opencode'));
    const outer = vi.fn(); window.addEventListener('keydown', outer);
    await show();
    await click(toggle('mixed in OpenCode'));
    expect(m.use).not.toHaveBeenCalled();
    await escape();
    expect(screen.queryByText(/Which should OpenCode get/)).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
    await click(toggle('mixed in OpenCode'));
    await click(button('The one in Codex'));
    expect(m.use).toHaveBeenCalledWith('mixed', 'opencode', true, 'codex', 'local');
  });
});

describe('removing', () => {
  it('asks first, from the agents ticked', async () => {
    m.remove.mockResolvedValue(ok('claude'));
    await show();
    await click(button('Show details of docs'));
    await click(button('Remove…'));
    expect(m.remove).not.toHaveBeenCalled();
    await click(screen.getByRole('checkbox', { name: 'Codex' }));
    await click(button('Remove'));
    expect(m.remove).toHaveBeenCalledWith('docs', ['claude'], 'local');
    expect(screen.getByText('Removed docs.')).toBeTruthy();
  });
  it('offers nothing for a locked one but the reason', async () => {
    await show();
    await unfold();
    await click(button('Show details of plug'));
    expect(within(row('plug')).getByText('It comes with the figma plugin.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Edit|Remove)/ })).toBeNull();
  });
});

describe('the form', () => {
  it('adds a server, and shows which agents were left out', async () => {
    m.create.mockResolvedValue({ results: [{ agent: 'claude', ok: true }, { agent: 'codex', ok: false, error: 'Codex can’t.' }] });
    await show();
    await click(button('Add server'));
    await click(button('Fill it in yourself'));
    await type('Name', 'docs2');
    await type('Command', 'npx -y docs-mcp');
    await click(button('Add variable'));
    await type('Variable 1 name', 'KEY');
    expect((screen.getByLabelText('KEY value') as HTMLInputElement).type).toBe('password');
    await type('KEY value', 'invented-secret');
    await click(screen.getByRole('checkbox', { name: 'OpenCode' }));
    m.list.mockResolvedValue(all([{ ...docs, id: 'yours:docs2', name: 'docs2' }]));
    await click(button('Add'));
    expect(m.create).toHaveBeenCalledWith({ name: 'docs2', agents: ['claude', 'codex'], settings: { kind: 'local', command: { text: 'npx' }, args: [{ text: '-y' }, { text: 'docs-mcp' }], env: [{ name: 'KEY', value: { text: 'invented-secret' } }] } }, 'local');
    expect(within(row('docs2')).getByRole('alert').textContent).toBe('Codex: Codex can’t.');
  });
  it('stays open with each reason when it was saved nowhere', async () => {
    m.create.mockResolvedValue({ results: [{ agent: 'claude', ok: false, error: 'No room.' }] });
    await show();
    await click(button('Add server'));
    await click(button('Fill it in yourself'));
    await type('Name', 'x'); await type('Command', 'x');
    await click(button('Add'));
    expect(screen.getByRole('alert').textContent).toBe('Claude: No room.');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('x');
  });
  it('adds a popular one by only asking which agents', async () => {
    m.create.mockResolvedValue(ok('claude'));
    m.list.mockResolvedValue(all([{ ...docs, id: 'yours:figma', name: 'figma' }]));
    await show();
    await click(button('Add server'));
    expect((button(/^Figma/) as HTMLButtonElement).disabled).toBe(true);
    await click(button(/^Linear/));
    expect(screen.queryByLabelText('Name')).toBeNull();
    await escape();
    await click(button(/^Playwright/));
    await click(screen.getByRole('checkbox', { name: 'Codex' }));
    await click(button('Add'));
    expect(m.create).toHaveBeenCalledWith({ name: 'playwright', agents: ['claude', 'opencode'], settings: { kind: 'local', command: { text: 'npx' }, args: [{ text: '-y' }, { text: '@playwright/mcp@latest' }], env: [] } }, 'local');
  });
  it('fills in from pasted JSON', async () => {
    await show();
    await click(button('Add server'));
    await click(button('Paste settings'));
    await type(/^Paste the settings/, '{"mcpServers":{"a":{"command":"x"},"web2":{"url":"https://w.dev/mcp","timeout":3}}}');
    await click(button('Next'));
    await click(button('web2'));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('web2');
    expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe('https://w.dev/mcp');
    expect(screen.getByText(/timeout/)).toBeTruthy();
  });
  it('edits without seeing the secret, in the agents that agree', async () => {
    m.edit.mockResolvedValue(ok('claude', 'codex'));
    await show();
    await click(button('Show details of docs'));
    await click(button('Edit'));
    expect(screen.getByText('Saved value, hidden')).toBeTruthy();
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true);
    await click(button('Replace API_KEY value'));
    await click(button('Leave API_KEY value as is'));
    await type('Argument 1', 'docs-mcp@2');
    await click(button('Save'));
    expect(m.edit).toHaveBeenCalledWith('docs', { from: 'claude', agents: [{ id: 'claude', rev: 'r1' }, { id: 'codex', rev: 'r2' }], settings: { kind: 'local', command: { keep: 'command' }, args: [{ text: 'docs-mcp@2' }], env: [{ name: 'API_KEY', value: { keep: 'API_KEY' } }] } }, 'local');
  });
  it('leaves an agent with different settings alone unless it is ticked', async () => {
    m.edit.mockResolvedValue(ok('codex'));
    await show();
    await click(button('Show details of mixed'));
    await click(button('Edit in Codex'));
    await type('Command', 'uvx');
    await click(screen.getByRole('checkbox', { name: 'Use these settings in Claude too' }));
    await click(button('Save'));
    expect(m.edit.mock.calls[0]![1].agents).toEqual([{ id: 'codex', rev: 'm2' }, { id: 'claude', rev: 'm1' }]);
    m.edit.mockClear();
    await click(button('Show details of mixed'));
    await click(button('Edit in Codex'));
    await type('Command', 'uvx');
    await click(button('Save'));
    expect(m.edit.mock.calls[0]![1].agents).toEqual([{ id: 'codex', rev: 'm2' }]);
  });
  it('stops telling an agent about a failure once it changes the command', async () => {
    m.create.mockResolvedValue({ results: [{ agent: 'claude', ok: false, error: 'No room.' }] });
    await show();
    await click(button('Add server'));
    await click(button('Fill it in yourself'));
    await act(async () => { await runFormAction('form.fill', { fields: { Name: 'n', Command: 'npx' } }, false); });
    await click(button('Add'));
    expect((await runFormAction('form.read', {}, false)).text).toContain('No room.');
    await act(async () => { await runFormAction('form.fill', { fields: { Command: 'uvx' } }, false); });
    expect((await runFormAction('form.read', {}, false)).text).not.toContain('No room.');
  });
  it('never tells an agent driving it what was typed or saved', async () => {
    await show();
    await click(button('Add server'));
    await act(async () => { await runFormAction('form.fill', { fields: { Name: 'n', Command: 'npx', Arguments: '--token invented-secret', 'Environment variables': 'KEY=invented-secret', Agents: 'Claude' } }, false); });
    const seen = await runFormAction('form.read', {}, false);
    expect(seen.text).toContain('KEY: (typed, not shown)');
    expect(seen.text).not.toContain('invented-secret');
    expect(openForm()!.blocked).toBeNull();
    m.create.mockResolvedValue(ok('claude'));
    await act(async () => { await runFormAction('form.submit', {}, true); });
    expect(m.create.mock.calls[0]![0]).toMatchObject({ agents: ['claude'], settings: { args: [{ text: '--token' }, { text: 'invented-secret' }], env: [{ name: 'KEY', value: { text: 'invented-secret' } }] } });
  });
  it('asks before losing what was typed; Escape never reaches Settings', async () => {
    const outer = vi.fn(); window.addEventListener('keydown', outer);
    await show();
    await click(button('Add server'));
    await click(button('Fill it in yourself'));
    await type('Name', 'x');
    await escape();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await escape();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await escape();
    await click(button('Discard'));
    expect(row('docs')).toBeTruthy();
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });
  it('keeps an unsaved form when the machine changes, and saves it where it was opened', async () => {
    m.create.mockResolvedValue(ok('claude'));
    const r = await show();
    await click(button('Add server'));
    await click(button('Fill it in yourself'));
    await type('Name', 'x'); await type('Command', 'x');
    await act(async () => { r.rerender(<McpTab host="r1" />); });
    expect(screen.getByText(/for the machine you had open before/)).toBeTruthy();
    await click(button('Add'));
    expect(m.create.mock.calls[0]![1]).toBe('local');
  });
});
