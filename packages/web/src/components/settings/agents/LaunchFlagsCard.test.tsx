import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type LaunchFlags } from '../../../api';
import { LaunchFlagsCard } from './LaunchFlagsCard';

const none: LaunchFlags = { claude: '', codex: '', opencode: '', pi: '', antigravity: '' };
let store: LaunchFlags;
beforeEach(() => {
  store = { ...none, claude: '--model opus' };
  vi.spyOn(api.agentConfig, 'launchFlags').mockImplementation(async () => ({ flags: { ...store } }));
  vi.spyOn(api.agentConfig, 'setLaunchFlags').mockImplementation(async (agent, flags) => { store = { ...store, [agent]: flags.trim() }; return { flags: { ...store } }; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('LaunchFlagsCard', () => {
  it('shows what is saved and saves what is typed, on the chosen machine', async () => {
    render(<LaunchFlagsCard host="runner-1" />);
    const box = await screen.findByLabelText('Claude');
    expect((box as HTMLInputElement).value).toBe('--model opus');
    fireEvent.change(box, { target: { value: '--model sonnet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Claude flags' }));
    await waitFor(() => expect(api.agentConfig.setLaunchFlags).toHaveBeenCalledWith('claude', '--model sonnet', 'runner-1'));
    await screen.findByText('Saved');
  });

  it('the switch adds and removes the agent’s own flag, keeps the others, and says what it means', async () => {
    render(<LaunchFlagsCard host="local" />);
    await screen.findByLabelText('Claude');
    const [claude] = screen.getAllByRole('checkbox');
    fireEvent.click(claude!);
    await waitFor(() => expect(store.claude).toBe('--model opus --dangerously-skip-permissions'));
    await screen.findByText(/without asking you/);
    await waitFor(() => expect((claude as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(claude!);
    await waitFor(() => expect(store.claude).toBe('--model opus'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(4); // Pi never asks
  });

  it('Antigravity has its own; a machine too old for it shows no row', async () => {
    const view = render(<LaunchFlagsCard host="local" />);
    await screen.findByLabelText('Antigravity');
    fireEvent.click(screen.getAllByRole('checkbox')[3]!);
    await waitFor(() => expect(store.antigravity).toBe('--dangerously-skip-permissions'));
    view.unmount();
    const { antigravity: _, ...old } = none;
    vi.mocked(api.agentConfig.launchFlags).mockResolvedValueOnce({ flags: old as LaunchFlags });
    render(<LaunchFlagsCard host="old-runner" />);
    await screen.findByLabelText('Pi');
    expect(screen.queryByLabelText('Antigravity')).toBeNull();
  });

  it('a refusal is shown beside that agent and the text is kept', async () => {
    vi.mocked(api.agentConfig.setLaunchFlags).mockRejectedValueOnce(new Error("--print can't be used here: the tab would close at once."));
    render(<LaunchFlagsCard host="local" />);
    const box = await screen.findByLabelText('Codex');
    fireEvent.change(box, { target: { value: '--print' } });
    fireEvent.submit(box.closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toContain('close at once');
    expect((box as HTMLInputElement).value).toBe('--print');
  });

  it('a failed load can be tried again', async () => {
    vi.mocked(api.agentConfig.launchFlags).mockRejectedValueOnce(new Error('That machine is offline'));
    render(<LaunchFlagsCard host="r" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await screen.findByLabelText('Claude');
  });
});
