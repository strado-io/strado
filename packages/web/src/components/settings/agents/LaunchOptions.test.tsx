import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type AgentMode, type LaunchFlags } from '../../../api';
import { asksText, LaunchOptions } from './LaunchOptions';

let store: LaunchFlags;
beforeEach(() => {
  store = { claude: '--model opus', codex: '', opencode: '', pi: '', antigravity: '' };
  vi.spyOn(api.agentConfig, 'setLaunchFlags').mockImplementation(async (agent, flags) => { store = { ...store, [agent]: flags.trim() }; return { flags: { ...store } }; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function Show({ id, label, host = 'local' }: { id: AgentMode; label: string; host?: string }) {
  const [flags, setFlags] = useState(store);
  return <LaunchOptions id={id} label={label} host={host} saved={flags[id]} onSaved={setFlags} />;
}

describe('LaunchOptions', () => {
  it('shows what is saved and saves what is typed, on the chosen machine', async () => {
    render(<Show id="claude" label="Claude" host="runner-1" />);
    const box = screen.getByLabelText('Claude launch flags');
    expect(box).toHaveValue('--model opus');
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.change(box, { target: { value: '--model sonnet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Claude flags' }));
    await waitFor(() => expect(api.agentConfig.setLaunchFlags).toHaveBeenCalledWith('claude', '--model sonnet', 'runner-1'));
    await screen.findByText('Saved');
  });

  it.each([['claude', '--dangerously-skip-permissions'], ['codex', '--dangerously-bypass-approvals-and-sandbox'], ['opencode', '--auto'], ['antigravity', '--dangerously-skip-permissions']] as const)(
    'the switch adds and removes %s’s own flag, keeps the others, and says what it means', async (id, flag) => {
      store = { ...store, [id]: '--x y' };
      render(<Show id={id} label="It" />);
      const never = screen.getByRole('switch', { name: 'It: act without asking' });
      fireEvent.click(never);
      await waitFor(() => expect(store[id]).toBe(`--x y ${flag}`));
      await screen.findByText(/any file it can reach without asking you/);
      await waitFor(() => expect(never).not.toHaveAttribute('aria-disabled'));
      fireEvent.click(never);
      await waitFor(() => expect(store[id]).toBe('--x y'));
    });

  it('turning the switch off leaves quoted text as it was, the flag’s name in it included', async () => {
    const quoted = '--append-system-prompt "a  b --dangerously-skip-permissions c"';
    store = { ...store, claude: `${quoted} --dangerously-skip-permissions --model opus` };
    render(<Show id="claude" label="Claude" />);
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(store.claude).toBe(`${quoted} --model opus`));
    expect(asksText('claude', quoted)).toBe('Asks before acting');
  });

  it('has no switch for Pi, which never asks', () => {
    render(<Show id="pi" label="Pi" />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/Pi never asks/)).toBeInTheDocument();
    expect(asksText('pi', '')).toBe('Acts without asking');
  });

  it('a refusal is shown and the text is kept', async () => {
    vi.mocked(api.agentConfig.setLaunchFlags).mockRejectedValueOnce(Object.assign(new Error("--print can't be used here: the tab would close at once."), { code: 'VALIDATION' }));
    render(<Show id="codex" label="Codex" />);
    const box = screen.getByLabelText('Codex launch flags');
    fireEvent.change(box, { target: { value: '--print' } });
    fireEvent.submit(box.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('close at once');
    expect(box).toHaveValue('--print');
  });
});
