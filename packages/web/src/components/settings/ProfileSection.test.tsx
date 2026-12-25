import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const profileGet = vi.hoisted(() => vi.fn());
const profileSave = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({
  api: {
    profile: { get: profileGet, save: profileSave },
  },
}));

import { ProfileSection } from './ProfileSection';

describe('ProfileSection', () => {
  it('renders initials from the full name and saves edits', async () => {
    profileGet.mockResolvedValue({ fullName: 'Kamlesh Bishnoi', callMe: 'kamlesh', telemetryOptOut: false });
    profileSave.mockResolvedValue({ fullName: 'Kamlesh Bishnoi', callMe: 'KB', telemetryOptOut: false });
    render(<ProfileSection />);

    await waitFor(() => expect(screen.getByText('KB')).toBeInTheDocument()); // avatar initials
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    const callMe = screen.getByLabelText(/call you/i);
    fireEvent.change(callMe, { target: { value: 'KB' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(profileSave).toHaveBeenCalledWith({ fullName: 'Kamlesh Bishnoi', callMe: 'KB' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Changes saved');
    expect(screen.queryByLabelText(/anthropic api key/i)).toBeNull();
  });

  it('a failed load offers a retry, not an empty form that would overwrite the saved name', async () => {
    profileGet.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ fullName: 'Kamlesh Bishnoi', callMe: '', telemetryOptOut: false });
    render(<ProfileSection />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your profile.');
    expect(screen.queryByLabelText('Full name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Kamlesh Bishnoi');
  });
});
