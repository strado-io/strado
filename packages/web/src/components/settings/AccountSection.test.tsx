import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const licenseGet = vi.hoisted(() => vi.fn());
const authSignout = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ api: { license: { get: licenseGet }, auth: { signout: authSignout } } }));

import { AccountSection } from './AccountSection';

describe('AccountSection', () => {
  it('signout triggers a full reload so the gate re-evaluates', async () => {
    licenseGet.mockResolvedValue({
      required: true,
      apiUrl: '',
      license: { email: 'k@x.io', token: 't', name: 'Kamlesh', deviceId: 'd' },
      status: 'ok',
    });
    authSignout.mockResolvedValue(undefined);
    const reload = vi.fn();

    render(<AccountSection reload={reload} />);
    await screen.findByText('k@x.io');
    await userEvent.click(screen.getByRole('button', { name: /sign out/i }));

    await waitFor(() => expect(authSignout).toHaveBeenCalled());
    expect(reload).toHaveBeenCalled();
  });

  it('a failed read says so, instead of showing the sign-in panel', async () => {
    licenseGet.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ license: { email: 'k@x.io', token: 't', name: 'Kamlesh', deviceId: 'd' } });
    render(<AccountSection reload={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your account.');
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('k@x.io')).toBeInTheDocument();
  });

  it('does not label a signed-in email as an invite code', async () => {
    licenseGet.mockResolvedValue({
      required: true,
      apiUrl: '',
      license: { email: 'k@x.io', token: 't', name: 'Kamlesh', deviceId: 'd' },
      status: 'ok',
    });

    render(<AccountSection reload={vi.fn()} />);
    await screen.findByText('k@x.io');
    expect(screen.getByText('Signed in')).toBeInTheDocument();
    expect(screen.queryByText(/invite code/i)).not.toBeInTheDocument();
  });
});
