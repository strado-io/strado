import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { GithubSection } from './GithubSection';
import { GitlabSection } from './GitlabSection';
import { JiraSection } from './JiraSection';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('integration connection status', () => {
  it('lists a PAT host under the enterprise fallback and can test it', async () => {
    vi.spyOn(api.github, 'appStatus').mockResolvedValue({ installations: [] });
    vi.spyOn(api.github, 'config').mockResolvedValue({ hosts: ['github.com/strado-io'] });
    const testConfig = vi.spyOn(api.github, 'testConfig').mockResolvedValue({ ok: true, accounts: 1 });
    render(<GithubSection />);

    expect(await screen.findByText('github.com/strado-io')).toBeInTheDocument();
    expect(screen.getByText(/enterprise server or manual pat fallback/i).closest('details')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(testConfig).toHaveBeenCalled());
    expect(await screen.findByText('Connection is working.')).toBeInTheDocument();
  });

  it('shows GitLab as not connected when no host is configured', async () => {
    vi.spyOn(api.gitlab, 'config').mockResolvedValue({ hosts: [] });
    render(<GitlabSection />);

    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Personal access token')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect GitLab' }));
    expect(screen.getByLabelText('Personal access token')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect GitLab' })).toBeDisabled();
  });

  it('GitLab: a failed Remove says why; after a Remove no old test result is left', async () => {
    const config = vi.spyOn(api.gitlab, 'config').mockResolvedValue({ hosts: ['gitlab.com'] });
    vi.spyOn(api.gitlab, 'testConfig').mockResolvedValue({ ok: true } as never);
    const remove = vi.spyOn(api.gitlab, 'removeConfig').mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined as never);
    render(<GitlabSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connection is working.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('disk full')).toBeInTheDocument();
    config.mockResolvedValue({ hosts: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Connection is working.')).not.toBeInTheDocument();
    expect(screen.queryByText('disk full')).not.toBeInTheDocument();
  });

  it('Jira: typing in the form does not change the connected account shown, and Cancel drops it', async () => {
    vi.spyOn(api.jira, 'config').mockResolvedValue({ baseUrl: 'https://strado.atlassian.net', email: 'dev@strado.io', hasToken: true });
    render(<JiraSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit connection' }));
    fireEvent.change(screen.getByLabelText('Site URL'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'other@x.io' } });
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('dev@strado.io')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit connection' }));
    expect(screen.getByLabelText('Site URL')).toHaveValue('https://strado.atlassian.net');
    expect(screen.getByLabelText('Account email')).toHaveValue('dev@strado.io');
  });

  it('shows the configured Jira account', async () => {
    vi.spyOn(api.jira, 'config').mockResolvedValue({
      baseUrl: 'https://strado.atlassian.net',
      email: 'dev@strado.io',
      hasToken: true,
    });
    vi.spyOn(api.jira, 'testConfig').mockResolvedValue({ ok: true, accountName: 'Dev' });
    render(<JiraSection />);

    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('dev@strado.io')).toBeInTheDocument();
    expect(screen.getByText('https://strado.atlassian.net')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connection is working.')).toBeInTheDocument();
  });
});
