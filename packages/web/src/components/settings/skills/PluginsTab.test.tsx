import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentPlugin } from '../../../apiSkills';

const list = vi.hoisted(() => vi.fn());
vi.mock('../../../apiSkills', () => ({ extrasApi: { list } }));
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
beforeEach(() => { list.mockReset(); });

describe('PluginsTab', () => {
  it('shows each plugin under its agent with what it brings', async () => {
    await open([plugin(), plugin({ name: 'Figma', agent: 'codex', enabled: false, version: undefined, brings: { ...none, mcp: 1 } })]);
    const claude = within(screen.getByRole('region', { name: 'Claude' }));
    for (const text of ['superpowers', '7.0.2', 'Ways of working', 'From official', 'On', '14 skills, 2 hooks, 1 command']) expect(claude.getByText(text)).toBeInTheDocument();
    const codex = within(screen.getByRole('region', { name: 'Codex' }));
    expect(codex.getByText('Off')).toBeInTheDocument();
    expect(codex.getByText('1 MCP server')).toBeInTheDocument();
    expect(screen.getByText(/Settings → Coding agents/)).toBeInTheDocument();
  });

  it('filters by agent', async () => {
    await open([plugin(), plugin({ name: 'mine', agent: 'pi', brings: none })]);
    fireEvent.change(screen.getByLabelText('Agent'), { target: { value: 'pi' } });
    expect(screen.queryByText('superpowers')).toBeNull();
    expect(screen.getByText('mine')).toBeInTheDocument();
  });

  it('explains plugins when there are none, and keeps what could not be read', async () => {
    await open([], ['Something is off.']);
    expect(screen.getByText(/A plugin adds several things to an agent at once/)).toBeInTheDocument();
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
