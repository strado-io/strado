import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentPlugin } from '../../../apiSkills';

const { list, ...api } = vi.hoisted(() => ({ list: vi.fn(), catalog: vi.fn(), addPlugin: vi.fn(), switchPlugin: vi.fn(), removePlugin: vi.fn() }));
vi.mock('../../../apiSkills', () => ({ extrasApi: { list, ...api } }));
import { bringsText, PluginsTab } from './PluginsTab';

const plugin = (over: Partial<AgentPlugin> = {}): AgentPlugin => ({
  id: over.name ?? 'p', agent: 'claude', name: 'superpowers', description: 'Ways of working', version: '7.0.2', from: 'official', enabled: true,
  brings: { skills: 14, hooks: 2, commands: 1, mcp: 0 }, ...over,
});
const none = { skills: 0, hooks: 0, commands: 0, mcp: 0 };
const open = async (plugins: AgentPlugin[], problems: string[] = []) => {
  list.mockResolvedValue({ hooks: [], plugins, problems });
  render(<PluginsTab host="local" />);
  await act(async () => {});
};
beforeEach(() => { for (const f of [list, ...Object.values(api)]) f.mockReset(); });
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const toggle = (name: string) => screen.getByRole('switch', { name });

describe('PluginsTab', () => {
  it('shows a plugin once, lit in each agent where it is on', async () => {
    await open([plugin(), plugin({ id: 'c', agent: 'codex', enabled: false, version: undefined, brings: { ...none, mcp: 1 } })]);
    expect(screen.getAllByTestId('plugin-name').map((e) => e.textContent)).toEqual(['superpowers']);
    expect(toggle('superpowers in Claude')).toHaveAttribute('aria-checked', 'true');
    expect(toggle('superpowers in Codex')).toHaveAttribute('aria-checked', 'false');
    await click(button(/^superpowers/));
    expect(screen.getByText('14 skills, 2 hooks, 1 command. Version 7.0.2. From official')).toBeInTheDocument();
    expect(screen.getByText('1 MCP server. From official')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('turns one off, shows why another can’t be, and removes after asking', async () => {
    api.switchPlugin.mockResolvedValue({ results: [{ agent: 'claude', ok: false, error: 'Claude said no.' }] });
    api.removePlugin.mockResolvedValue({ results: [{ agent: 'claude', ok: true }] });
    await open([plugin({ canToggle: true, canRemove: true }), plugin({ name: 'synced' })]);
    await click(toggle('superpowers in Claude'));
    expect(api.switchPlugin).toHaveBeenCalledWith('p', false, 'local');
    expect(screen.getByRole('alert')).toHaveTextContent('Claude said no.');
    await click(toggle('synced in Claude'));
    expect(api.switchPlugin).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Change it in Claude itself.')).toBeInTheDocument();
    await click(button(/^superpowers/));
    await click(button('Remove superpowers from Claude'));
    expect(api.removePlugin).not.toHaveBeenCalled();
    await click(button('Remove'));
    expect(api.removePlugin).toHaveBeenCalledWith('p', 'local');
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('shows one agent’s', async () => {
    await open([plugin(), plugin({ name: 'mine', agent: 'pi', brings: none })]);
    await click(button('Pi, 1'));
    expect(screen.queryByText('superpowers')).toBeNull();
    expect(screen.getByText('mine')).toBeInTheDocument();
  });

  it('finds one in the catalogue and installs it only after a yes', async () => {
    api.catalog.mockResolvedValue({ plugins: [{ ref: 'lint@official', name: 'lint', description: 'Checks code', from: 'official' }, { ref: 'x@official', name: 'x', description: '', from: 'official', installed: true }], total: 900 });
    api.addPlugin.mockResolvedValue({ results: [{ agent: 'claude', ok: true, note: 'It has options.' }] });
    await open([plugin()]);
    await click(button('Add plugin'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(api.catalog).toHaveBeenCalledWith('claude', '', 'local');
    expect(screen.getByText('898 more. Search to find them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install x' })).toBeNull();
    await click(button('Install lint'));
    expect(api.addPlugin).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('only install one you trust');
    await click(button('Install'));
    expect(api.addPlugin).toHaveBeenCalledWith({ agent: 'claude', ref: 'lint@official' }, 'local');
    expect(screen.getByText(/Installed lint in Claude.*It has options\./)).toBeInTheDocument();
  });

  it('takes a typed name for an agent without a catalogue, and shows a failure', async () => {
    api.catalog.mockResolvedValue({ plugins: [], total: 0, free: 'npm:some-pi-package' });
    api.addPlugin.mockResolvedValue({ results: [{ agent: 'pi', ok: false, error: 'There is no such package.' }] });
    await open([plugin()]);
    await click(button('Add plugin'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    await click(button('Pi'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    fireEvent.change(screen.getByLabelText('Package name or address'), { target: { value: 'npm:nope' } });
    await click(button('Install'));
    await click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Install' }));
    expect(api.addPlugin).toHaveBeenCalledWith({ agent: 'pi', ref: 'npm:nope' }, 'local');
    expect(screen.getByRole('alert')).toHaveTextContent('There is no such package.');
  });

  it('keeps the search box while something is searched, even when few plugins are left', async () => {
    const many = Array.from({ length: 8 }, (_, i) => plugin({ name: `other${i}` }));
    api.removePlugin.mockResolvedValue({ results: [{ agent: 'claude', ok: true }] });
    await open([...many, plugin({ name: 'lint', canRemove: true })]);
    fireEvent.change(screen.getByLabelText('Search plugins'), { target: { value: 'lint' } });
    list.mockResolvedValue({ hooks: [], plugins: many, problems: [] });
    await click(button(/^lint/));
    await click(button('Remove lint from Claude'));
    await click(button('Remove'));
    expect(screen.getByText('No plugins match.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search plugins'), { target: { value: '' } });
    expect(screen.getAllByTestId('plugin-name')).toHaveLength(8);
    expect(screen.queryByLabelText('Search plugins')).toBeNull();
  });

  it('shows no search for an agent without a catalogue, whatever was typed for another', async () => {
    api.catalog.mockImplementation(async (agent: string) => (agent === 'pi' ? { plugins: [], total: 0, free: 'npm:x' } : { plugins: [], total: 0 }));
    await open([plugin()]);
    await click(button('Add plugin'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    fireEvent.change(screen.getByLabelText('Search plugins'), { target: { value: 'lint' } });
    await click(button('Pi'));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(screen.getByLabelText('Package name or address')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search plugins')).toBeNull();
  });

  it('explains plugins when there are none, and keeps what could not be read', async () => {
    await open([], ['Something is off.']);
    expect(screen.getByText(/A plugin is a bundle someone made/)).toBeInTheDocument();
    await click(button(/^Note/));
    expect(screen.getByText('Something is off.')).toBeInTheDocument();
  });

  it('offers a retry after a failure', async () => {
    list.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'TIMEOUT' })).mockResolvedValue({ hooks: [], plugins: [plugin()], problems: [] });
    render(<PluginsTab host="local" />);
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the plugins. It took too long to answer.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(screen.getByText('superpowers')).toBeInTheDocument();
  });

  it('does not guess what a plugin made of code brings', () => {
    expect(bringsText(plugin({ agent: 'opencode', brings: none }))).toBe('Runs its own code');
    expect(bringsText(plugin({ brings: none }))).toBe('');
  });
});
