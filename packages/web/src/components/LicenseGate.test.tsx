import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LicenseGate } from './LicenseGate';
import { api } from '../api';
import { initTelemetry } from '../telemetry';

// Mocked once at module scope; each test sets the resolved values it needs on
// these same mock functions rather than re-mocking the module.
vi.mock('../api', () => ({
  api: {
    license: { get: vi.fn(), verify: vi.fn() },
    profile: { get: vi.fn(async () => ({ telemetryOptOut: true })) },
    auth: { start: vi.fn(), poll: vi.fn(), signout: vi.fn() },
  },
}));

vi.mock('../telemetry', () => ({ initTelemetry: vi.fn(), track: vi.fn() }));

const activeLicense = { code: 'STRADO-AAAA-BBBB', token: 'f'.repeat(64), name: 'Friend', deviceId: 'd'.repeat(12) };

/** The gate around an app, for an install in this state (signed in and fresh unless told otherwise). */
function renderGate(over: Partial<Awaited<ReturnType<typeof api.license.get>>> = {}) {
  vi.mocked(api.license.get).mockResolvedValue({
    required: true, apiUrl: 'https://api.test', telemetry: true, license: activeLicense, status: 'ok', ...over,
  });
  render(<LicenseGate><div>app</div></LicenseGate>);
}

describe('LicenseGate', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders children directly when the gate is not required (dev)', async () => {
    renderGate({ required: false, license: null, status: 'none' });
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
  });

  it('renders children when a license is fresh, and verifies through the local server', async () => {
    vi.mocked(api.license.verify).mockResolvedValue({ ok: true });
    renderGate();
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
    expect(initTelemetry).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    // The heartbeat now goes through the local server (Task 7's endpoint), not
    // straight to the cloud, so the local server can stamp lastVerifiedAt.
    await waitFor(() => expect(api.license.verify).toHaveBeenCalled());
  });

  it('offers sign-in and no invite-code box', async () => {
    renderGate({ license: null, status: 'none' });
    await waitFor(() => expect(screen.getByText(/sign in/i)).toBeInTheDocument());
    expect(screen.queryByPlaceholderText(/STRADO-/i)).not.toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
  });

  it('keeps telemetry off when the opt-out cannot be read', async () => {
    vi.mocked(api.license.verify).mockResolvedValue({ ok: true });
    vi.mocked(api.profile.get).mockRejectedValueOnce(new Error('401'));
    renderGate();
    await waitFor(() => expect(initTelemetry).toHaveBeenCalledWith(expect.objectContaining({ enabled: false })));
  });

  it('a revoked verify locks the app', async () => {
    vi.mocked(api.license.verify).mockResolvedValue({ ok: false, reason: 'revoked' });
    renderGate();
    // The renderer opens the app immediately on a stored license and only
    // locks once the background verify call resolves as revoked, so we assert
    // on the settled state rather than an in-between render.
    await waitFor(() => expect(screen.getByText(/sign in/i)).toBeInTheDocument());
    expect(screen.queryByText('app')).not.toBeInTheDocument();
  });

  it('an unreachable verify does not lock the app — offline is not revoked', async () => {
    vi.mocked(api.license.verify).mockRejectedValue(new Error('network error'));
    renderGate();
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
    await waitFor(() => expect(api.license.verify).toHaveBeenCalled());
    // still open after the rejected verify call settles
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('a resolved "unreachable" verify (the actual shape the local server returns when the cloud is unreachable) does not lock the app either', async () => {
    vi.mocked(api.license.verify).mockResolvedValue({ ok: false, reason: 'unreachable' });
    renderGate();
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
    await waitFor(() => expect(api.license.verify).toHaveBeenCalled());
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  // The grace window (Task 6) has run out: the local server's own
  // licenseState() already says 'stale', which is what GET /api/license now
  // reports. Without a distinct screen for this, the app would render as if
  // everything were fine while every API call silently 401s underneath it.
  it('a stale license shows a reconnect screen, never the app, with a way forward', async () => {
    // Still genuinely offline: the background verify that fires on mount also
    // fails, so this does not silently self-heal into looking fine.
    vi.mocked(api.license.verify).mockRejectedValue(new Error('network error'));
    renderGate({ status: 'stale' });
    await waitFor(() => expect(api.license.verify).toHaveBeenCalled());
    expect(screen.queryByText('app')).not.toBeInTheDocument();
    // Distinct from the plain signed-out screen: it must say the license
    // itself is the problem, not "you aren't signed in".
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    // ...and still offers a way out that doesn't depend on connectivity.
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
  });

  it('a stale license that reaches the cloud in the background opens the app on its own', async () => {
    vi.mocked(api.license.verify).mockResolvedValue({ ok: true });
    renderGate({ status: 'stale' });
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
  });

  it('clicking Retry on the reconnect screen re-verifies and opens the app once it succeeds', async () => {
    vi.mocked(api.license.verify).mockRejectedValueOnce(new Error('network error'));
    renderGate({ status: 'stale' });
    const retryButton = await screen.findByRole('button', { name: /retry/i });
    // Still offline, whichever way that shows: it says so.
    vi.mocked(api.license.verify).mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
    fireEvent.click(retryButton);
    expect(await screen.findByRole('alert')).toHaveTextContent(/still couldn’t confirm/i);
    vi.mocked(api.license.verify).mockRejectedValueOnce(new Error('timed out'));
    fireEvent.click(retryButton);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    vi.mocked(api.license.verify).mockResolvedValueOnce({ ok: true });
    fireEvent.click(retryButton);
    await waitFor(() => expect(screen.getByText('app')).toBeInTheDocument());
  });
});
