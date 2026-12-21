import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { UsageAccount } from '../../types';
import { UsagePopoverBody } from './UsagePopover';

const NOW = Date.UTC(2026, 11, 21, 18, 0);
const H = 3_600_000;
const ACCOUNTS: UsageAccount[] = [
  { agent: 'claude', measuredAt: NOW, accountLabel: 'k@x.io', plan: 'MAX', credentialSource: 'Keychain', quotaStatus: 'official',
    windows: [{ label: 'Session (5h)', usedPercent: 18, resetsAt: NOW + 2 * H }, { label: 'Weekly', usedPercent: 39, resetsAt: NOW + 96 * H }, { label: 'Weekly · Fable', usedPercent: 0, resetsAt: NOW + 96 * H }] },
  { agent: 'codex', measuredAt: NOW - 12 * 60_000, accountLabel: 'k@x.io', plan: 'PLUS', credentialSource: '~/.codex', quotaStatus: 'official',
    windows: [{ label: '5h', usedPercent: 50, resetsAt: NOW + H }] },
  { agent: 'antigravity', measuredAt: NOW, accountLabel: 'Antigravity', plan: null, credentialSource: 'agy', quotaStatus: 'official',
    windows: [
      { label: 'Gemini · 5h', usedPercent: 2.2, resetsAt: NOW + 2 * H + 27 * 60_000 },
      { label: 'Gemini · Weekly', usedPercent: 31.9, resetsAt: NOW + 73 * H },
      { label: 'Claude & GPT · 5h', usedPercent: 0, resetsAt: null },
      { label: 'Claude & GPT · Weekly', usedPercent: 0, resetsAt: null },
    ] },
];

const row = (label: string) => screen.getByText(label).closest('[data-quota-row]') as HTMLElement;

describe('UsagePopoverBody', () => {
  it('lists every agent in order with what is left of each limit', () => {
    render(<UsagePopoverBody accounts={ACCOUNTS} now={NOW} />);
    const heads = screen.getAllByTestId('usage-agent').map((el) => el.textContent);
    expect(heads).toEqual(['Claude Code · MAX', 'Codex · PLUS', 'Antigravity']);
    // Plain rows, as ChatGPT's own usage menu reads: "5-hour limit … 82% left".
    const claude5h = screen.getAllByText('5-hour limit')[0]!.closest('[data-quota-row]') as HTMLElement;
    expect(within(claude5h).getByText('82% left')).toBeInTheDocument();
    expect(within(claude5h).getByText('2h 0m')).toBeInTheDocument();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(within(row('Gemini · 5-hour limit')).getByText('98% left')).toBeInTheDocument();
    expect(within(row('Gemini · Weekly limit')).getByText('68% left')).toBeInTheDocument();
    expect(within(row('Weekly limit · Fable')).getByText('100% left')).toBeInTheDocument();
    const gpt = row('Claude & GPT · Weekly limit');
    expect(within(gpt).getByText('100% left')).toBeInTheDocument();
    expect(gpt.querySelector('[data-reset]')).toBeNull();
  });

  it('says how old Codex numbers are', () => {
    render(<UsagePopoverBody accounts={ACCOUNTS} now={NOW} />);
    expect(screen.getByText('as of 12m ago')).toBeInTheDocument();
  });

  it('an agent with no limits says so; no agents at all says so', () => {
    const { unmount } = render(<UsagePopoverBody now={NOW} accounts={[{ ...ACCOUNTS[1]!, quotaStatus: 'unavailable', windows: [] }]} />);
    expect(screen.getByText('No limits reported')).toBeInTheDocument();
    unmount();
    render(<UsagePopoverBody accounts={[]} now={NOW} />);
    expect(screen.getByText('No agent limits to show')).toBeInTheDocument();
  });
});
