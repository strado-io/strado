import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetQuotaCache } from '../../hooks/usage';

const mocks = vi.hoisted(() => ({ accounts: vi.fn(), overlay: vi.fn() }));
vi.mock('../../api', () => ({ api: { usage: { accounts: mocks.accounts } } }));
vi.mock('../../contexts/RendererOverlay', () => ({ useRendererOverlay: mocks.overlay }));

import { SidebarNav } from './SidebarNav';

const account = (agent: 'claude' | 'antigravity') => ({
  agent, measuredAt: Date.now(), accountLabel: agent, plan: null, credentialSource: 'x', quotaStatus: 'official',
  windows: [{ label: `${agent} 5h`, usedPercent: 10, resetsAt: null }],
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const usage = () => screen.getByRole('button', { name: 'Usage' });
const dialog = () => screen.queryByRole('dialog', { name: 'Agent usage' });

beforeEach(() => {
  vi.useFakeTimers();
  resetQuotaCache();
  mocks.accounts.mockReset().mockResolvedValue([account('claude'), account('antigravity')]);
  mocks.overlay.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

function show(onSelect = vi.fn()) {
  render(<SidebarNav wsId="default" selected={null} onSelect={onSelect} onOpenSettings={vi.fn()} />);
  return onSelect;
}

describe('SidebarNav usage popover', () => {
  it('hovering Usage shows every agent after a short pause', async () => {
    show();
    await flush();
    fireEvent.mouseEnter(usage());
    expect(dialog()).toBeNull();
    act(() => { vi.advanceTimersByTime(300); });
    expect(dialog()).not.toBeNull();
    expect(screen.getByText('claude 5h')).toBeInTheDocument();
    expect(screen.getByText('antigravity 5h')).toBeInTheDocument();
    expect(mocks.overlay).toHaveBeenLastCalledWith(true);
  });

  it('moving from the button into the popover keeps it; leaving both closes it', async () => {
    show();
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.mouseLeave(usage());
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.mouseEnter(dialog()!);
    act(() => { vi.advanceTimersByTime(500); });
    expect(dialog()).not.toBeNull();
    fireEvent.mouseLeave(dialog()!);
    act(() => { vi.advanceTimersByTime(150); });
    expect(dialog()).toBeNull();
    expect(mocks.overlay).toHaveBeenLastCalledWith(false);
  });

  it('a click opens the popover, not the Usage page; Escape closes it', async () => {
    const onSelect = show();
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.click(usage());
    // The icon no longer navigates: "Open usage details" in the popover does.
    expect(onSelect).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog()).toBeNull();
    // A click opens it at once, no hover pause (touchpads, keyboard Enter).
    fireEvent.click(usage());
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.focus(usage());
    act(() => { vi.advanceTimersByTime(300); });
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog()).toBeNull();
  });

  it('Refresh asks for fresh limits and shows them, keeping the popover open', async () => {
    show();
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.mouseEnter(dialog()!);
    mocks.accounts.mockResolvedValueOnce([{ ...account('claude'), windows: [{ label: 'claude 5h', usedPercent: 60, resetsAt: null }] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
    await flush();
    expect(mocks.accounts).toHaveBeenLastCalledWith('default', true);
    expect(dialog()).not.toBeNull();
    expect(screen.getByText('40% left')).toBeInTheDocument();
  });

  it('keyboard: Tab from Usage moves into the popover to Refresh, and it stays open', async () => {
    show();
    await flush();
    fireEvent.focus(usage());
    act(() => { vi.advanceTimersByTime(300); });
    const refresh = screen.getByRole('button', { name: 'Refresh limits' });
    fireEvent.keyDown(usage(), { key: 'Tab' });
    expect(document.activeElement).toBe(refresh);
    fireEvent.blur(usage(), { relatedTarget: refresh });
    fireEvent.focus(refresh);
    act(() => { vi.advanceTimersByTime(500); });
    expect(dialog()).not.toBeNull();
    fireEvent.blur(refresh, { relatedTarget: document.body });
    act(() => { vi.advanceTimersByTime(150); });
    expect(dialog()).toBeNull();
  });

  it('clicking Refresh while Usage still has focus keeps the popover open', async () => {
    show();
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.mouseEnter(dialog()!);
    const refresh = screen.getByRole('button', { name: 'Refresh limits' });
    fireEvent.blur(usage(), { relatedTarget: refresh });
    act(() => { vi.advanceTimersByTime(500); });
    expect(dialog()).not.toBeNull();
  });

  it('says it is loading, not that there are no limits, before the first answer', async () => {
    mocks.accounts.mockReset().mockReturnValue(new Promise(() => {}));
    show();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    expect(screen.getByText('Loading limits…')).toBeInTheDocument();
    expect(screen.queryByText('No agent limits to show')).toBeNull();
  });

  it('"Open usage details" at the bottom opens the Usage page and closes the popover', async () => {
    const onSelect = show();
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.click(screen.getByRole('button', { name: 'Open usage details' }));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'usage' });
    expect(dialog()).toBeNull();
  });

  it('the icon is a split ring: top half the closest 5-hour limit, bottom half the closest weekly', async () => {
    mocks.accounts.mockReset().mockResolvedValue([
      { ...account('claude'), windows: [
        { label: 'Session (5h)', usedPercent: 10, resetsAt: null },
        { label: 'Weekly', usedPercent: 40, resetsAt: null },
      ] },
      { ...account('antigravity'), windows: [
        { label: 'Gemini · 5h', usedPercent: 75, resetsAt: null },
        { label: 'Gemini · Weekly', usedPercent: 20, resetsAt: null },
      ] },
    ]);
    show();
    await flush();
    const top = usage().querySelector('[data-ring-half="5h"]')!;
    const bottom = usage().querySelector('[data-ring-half="weekly"]')!;
    expect(top).toHaveAttribute('data-left', '25');
    expect(top.getAttribute('class')).toContain('text-amber-400');
    expect(bottom).toHaveAttribute('data-left', '60');
    expect(bottom.getAttribute('class')).toContain('text-zinc-400');
  });

  it('without a workspace there is no popover', async () => {
    render(<SidebarNav selected={null} onSelect={vi.fn()} onOpenSettings={vi.fn()} />);
    await flush();
    fireEvent.mouseEnter(usage());
    act(() => { vi.advanceTimersByTime(500); });
    expect(dialog()).toBeNull();
  });
});
