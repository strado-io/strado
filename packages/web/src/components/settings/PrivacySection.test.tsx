import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const profileGet = vi.hoisted(() => vi.fn());
const profileSave = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ api: { profile: { get: profileGet, save: profileSave } } }));

import { PrivacySection } from './PrivacySection';

describe('PrivacySection', () => {
  it('persists the opt-out when toggled off', async () => {
    profileGet.mockResolvedValue({ fullName: '', callMe: '', telemetryOptOut: false });
    profileSave.mockResolvedValue({ fullName: '', callMe: '', telemetryOptOut: true });
    render(<PrivacySection />);
    const toggle = await screen.findByRole('checkbox', { name: 'Send usage counts' });
    expect(toggle).toBeChecked(); // sending is ON by default
    fireEvent.click(toggle);
    await waitFor(() => expect(profileSave).toHaveBeenCalledWith({ telemetryOptOut: true }));
  });

  it('a failed load does not show a choice the person may not have made', async () => {
    profileGet.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ telemetryOptOut: true });
    render(<PrivacySection />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this setting.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('checkbox')).not.toBeChecked();
  });

  it('names the services Strado contacts', async () => {
    profileGet.mockResolvedValue({ telemetryOptOut: false });
    render(<PrivacySection />);
    const list = await screen.findByRole('list', { name: 'Services Strado contacts' });
    for (const name of ['api.strado.io', 'GitHub', 'GitLab', 'Jira', 'Linear', 'Anthropic', 'OpenAI', 'OpenRouter', 'ElevenLabs']) expect(list).toHaveTextContent(name);
  });
});
