import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ token: vi.fn(), cloud: vi.fn() }));
vi.mock('../../src/services/cloudApi', () => ({ createCloudApi: () => api }));

const pro = { entitlements: { features: { jira: true } } };
let hasFeature: (feature: string) => Promise<boolean>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.resetModules();
  api.token.mockReset().mockResolvedValue('t1');
  api.cloud.mockReset().mockResolvedValue(pro);
  ({ hasFeature } = await import('../../src/services/entitlements'));
});
afterEach(() => { vi.useRealTimers(); });

describe('entitlements cache', () => {
  it('asks the cloud once a minute', async () => {
    expect(await hasFeature('jira')).toBe(true);
    expect(await hasFeature('jira')).toBe(true);
    expect(api.cloud).toHaveBeenCalledTimes(1);
  });

  it('one failed cloud call does not lock Pro features for a minute', async () => {
    api.cloud.mockRejectedValueOnce(new Error('timed out'));
    expect(await hasFeature('jira')).toBe(false);
    vi.setSystemTime(Date.now() + 6_000);
    expect(await hasFeature('jira')).toBe(true);
  });

  it('signing in, or switching account, takes effect at once', async () => {
    api.token.mockRejectedValueOnce(new Error('sign in first'));
    expect(await hasFeature('jira')).toBe(false);
    expect(await hasFeature('jira')).toBe(true);
    api.token.mockResolvedValue('t2');
    api.cloud.mockResolvedValue({ entitlements: { features: {} } });
    expect(await hasFeature('jira')).toBe(false);
  });
});
