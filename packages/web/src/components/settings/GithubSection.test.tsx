import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiModule from '../../api';
import { GithubSection } from './GithubSection';

const installation = {
  installationId: 42,
  accountLogin: 'strado-io',
  accountType: 'Organization' as const,
  repositorySelection: 'selected' as const,
  suspended: false,
};

beforeEach(() => {
  vi.spyOn(window, 'open').mockImplementation(() => null);
  vi.spyOn(apiModule.api.github, 'config').mockResolvedValue({ hosts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('GithubSection', () => {
  it('shows verified GitHub App installations without exposing a token', async () => {
    vi.spyOn(apiModule.api.github, 'appStatus').mockResolvedValue({ installations: [installation] });
    render(<GithubSection />);

    expect(await screen.findByText('strado-io')).toBeInTheDocument();
    expect(screen.getByText(/selected repositories/i)).toBeInTheDocument();
    expect(screen.getByText(/enterprise server or manual pat fallback/i).closest('details')).not.toHaveAttribute('open');
  });

  it('opens the install URL and polls until GitHub is connected', async () => {
    const status = vi.spyOn(apiModule.api.github, 'appStatus')
      .mockResolvedValueOnce({ installations: [] })
      .mockResolvedValueOnce({ installations: [installation] });
    vi.spyOn(apiModule.api.github, 'appConnect').mockResolvedValue({
      state: 'a'.repeat(64),
      url: 'https://github.com/apps/strado-cloud/installations/new?state=x',
      expiresAt: '2026-09-01T00:00:00Z',
    });
    render(<GithubSection />);
    await screen.findByRole('button', { name: /^connect github$/i });

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^connect github$/i }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(window.open).toHaveBeenCalledWith(
      'https://github.com/apps/strado-cloud/installations/new?state=x',
      '_blank',
      'noopener,noreferrer',
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(status).toHaveBeenCalledTimes(2);
    expect(screen.getByText('strado-io')).toBeInTheDocument();
  });

  it('waiting for GitHub shows a changed account, leaves the PAT form usable, and can be cancelled', async () => {
    const status = vi.spyOn(apiModule.api.github, 'appStatus').mockResolvedValue({ installations: [installation] });
    vi.spyOn(apiModule.api.github, 'appConnect').mockResolvedValue({ state: 'a', url: 'https://github.com/x', expiresAt: '2026-09-01T00:00:00Z' });
    render(<GithubSection />);
    await screen.findByText(/selected repositories/i);
    fireEvent.change(screen.getByPlaceholderText(/personal access token/i), { target: { value: 'ghp_x' } });
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add another GitHub account' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('button', { name: 'Waiting for GitHub…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /save pat/i })).toBeEnabled();
    status.mockResolvedValue({ installations: [{ ...installation, repositorySelection: 'all' }] });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByText(/all repositories/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Add another GitHub account' })).toBeEnabled();
    const calls = status.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(status).toHaveBeenCalledTimes(calls);
  });

  it('a failed Remove of a PAT host says why', async () => {
    vi.spyOn(apiModule.api.github, 'appStatus').mockResolvedValue({ installations: [] });
    vi.spyOn(apiModule.api.github, 'config').mockResolvedValue({ hosts: ['ghe.acme.io'] });
    vi.spyOn(apiModule.api.github, 'removeConfig').mockRejectedValue(new Error('disk full'));
    render(<GithubSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove', hidden: true }));
    expect(await screen.findByText('disk full')).toBeInTheDocument();
  });

  it('keeps PAT configuration behind the enterprise fallback', async () => {
    vi.spyOn(apiModule.api.github, 'appStatus').mockResolvedValue({ installations: [] });
    render(<GithubSection />);
    const summary = await screen.findByText(/enterprise server or manual pat fallback/i);
    fireEvent.click(summary);
    expect(screen.getByPlaceholderText(/personal access token/i)).toBeInTheDocument();
  });
});
