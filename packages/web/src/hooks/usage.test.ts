import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { resetQuotaCache, useQuotaAccountsState, useUsage } from './usage';
import type { UsageSummary } from '../types';

const summary = (cost: number): UsageSummary => ({
  range: { from: '2026-08-03', to: '2026-09-01' },
  pricing: { source: 'builtin', fetchedAt: null },
  totals: {
    cost, tokens: 100, cachedInput: 90, uncachedInput: 5, cacheWrite: 0,
    output: 5, cacheSavings: 1, cacheSavingsMultiple: 2,
  },
  byAgent: { claude: { cost, tokens: 100 }, codex: { cost: 0, tokens: 0 } },
  series: [{ date: '2026-09-01', claude: { cost, tokens: 100 }, codex: { cost: 0, tokens: 0 } }],
  models: [], worktrees: [], skipped: 0, bytesRead: 0,
});

const accounts = [{
  agent: 'claude' as const,
  measuredAt: Date.now(),
  accountLabel: 'dev@example.com',
  plan: 'TEAM',
  credentialSource: 'Keychain',
  windows: [{ label: 'Session (5h)', usedPercent: 2, resetsAt: null }],
  quotaStatus: 'official' as const,
}];

const mocks = vi.hoisted(() => ({
  summary: vi.fn(),
  accounts: vi.fn(),
}));

vi.mock('../api', () => ({
  api: { usage: { summary: mocks.summary, accounts: mocks.accounts } },
}));

beforeEach(() => {
  mocks.summary.mockReset().mockResolvedValue(summary(10));
  mocks.accounts.mockReset().mockResolvedValue(accounts);
});

describe('useUsage', () => {
  it('loads the summary and accounts for the workspace', async () => {
    const { result } = renderHook(() => useUsage('ws-1', 30));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.summary?.totals.cost).toBe(10);
    expect(result.current.accounts).toEqual(accounts);
    expect(mocks.summary).toHaveBeenCalledWith('ws-1', 30);
  });

  it('ignores a stale response that lands after a newer request', async () => {
    let resolveFirst: (value: UsageSummary) => void = () => {};
    mocks.summary.mockImplementationOnce(() => new Promise<UsageSummary>((resolve) => { resolveFirst = resolve; }));
    mocks.summary.mockResolvedValueOnce(summary(20));

    const { result, rerender } = renderHook(({ days }: { days: 7 | 30 | 90 }) => useUsage('ws-1', days), {
      initialProps: { days: 30 as 7 | 30 | 90 },
    });
    rerender({ days: 7 });
    await waitFor(() => expect(result.current.summary?.totals.cost).toBe(20));

    await act(async () => { resolveFirst(summary(999)); });

    expect(result.current.summary?.totals.cost).toBe(20);
  });

  it('keeps showing data while a refresh is in flight', async () => {
    const { result } = renderHook(() => useUsage('ws-1', 30));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => { result.current.refresh(); });

    expect(result.current.summary?.totals.cost).toBe(10);
    expect(result.current.refreshing).toBe(true);
    await waitFor(() => expect(result.current.refreshing).toBe(false));
  });

  it('surfaces an error without dropping the data it already had', async () => {
    const { result } = renderHook(() => useUsage('ws-1', 30));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mocks.summary.mockRejectedValueOnce(new Error('server down'));

    act(() => { result.current.refresh(); });

    await waitFor(() => expect(result.current.error).toBe('server down'));
    expect(result.current.summary?.totals.cost).toBe(10);
  });

  it('a failed accounts refresh keeps the limits it had', async () => {
    const { result } = renderHook(() => useUsage('ws-1', 30));
    await waitFor(() => expect(result.current.accounts).toEqual(accounts));
    mocks.accounts.mockRejectedValueOnce(new Error('server restarting'));
    mocks.summary.mockResolvedValueOnce(summary(20));
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(result.current.summary?.totals.cost).toBe(20));
    expect(result.current.accounts).toEqual(accounts);
  });

  it('still renders the summary when the accounts call fails', async () => {
    mocks.accounts.mockRejectedValueOnce(new Error('keychain locked'));

    const { result } = renderHook(() => useUsage('ws-1', 30));

    await waitFor(() => expect(result.current.summary?.totals.cost).toBe(10));
    expect(result.current.accounts).toEqual([]);
  });

  it('clears data when the workspace changes', async () => {
    const { result, rerender } = renderHook(({ ws }: { ws: string }) => useUsage(ws, 30), {
      initialProps: { ws: 'ws-1' },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    mocks.summary.mockImplementationOnce(() => new Promise(() => {}));
    rerender({ ws: 'ws-2' });

    expect(result.current.summary).toBeNull();
    expect(result.current.loading).toBe(true);
  });
});

describe('useQuotaAccountsState', () => {
  it('shares one request between several mounted views', async () => {
    resetQuotaCache();
    const { result } = renderHook(() => [useQuotaAccountsState('ws-1'), useQuotaAccountsState('ws-1'), useQuotaAccountsState('ws-1')]);

    await waitFor(() => expect(result.current.map((s) => s.accounts)).toEqual([accounts, accounts, accounts]));
    expect(mocks.accounts).toHaveBeenCalledTimes(1);
  });

  it('a failed poll keeps the last limits, but never another workspace\'s', async () => {
    resetQuotaCache();
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { result, rerender } = renderHook(({ ws }: { ws: string }) => useQuotaAccountsState(ws), { initialProps: { ws: 'ws-1' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.accounts).toEqual(accounts);

    mocks.accounts.mockRejectedValue(new Error('server restarting'));
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(mocks.accounts).toHaveBeenCalledTimes(2);
    expect(result.current.accounts).toEqual(accounts);

    rerender({ ws: 'ws-2' });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.accounts).toEqual([]);
  });
});
