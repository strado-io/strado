import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../../src/events/bus';
import { createToolInstaller, INSTALL_CHANNEL, type InstallEvent } from '../../src/services/toolInstall';

afterEach(() => { vi.unstubAllEnvs(); });

describe('createToolInstaller', () => {
  it('an install that cannot start says why, once', async () => {
    vi.stubEnv('PATH', '/nonexistent');
    const bus = createEventBus();
    const done: string[] = [];
    bus.on(INSTALL_CHANNEL, (evt) => {
      const e = evt as InstallEvent;
      if (e.type === 'done') done.push(e.data.message ?? '');
    });
    const installer = createToolInstaller(bus);
    expect(installer.start('claude')).toBe(true);
    await vi.waitFor(() => expect(done.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 100)); // 'close' follows 'error'
    expect(done).toEqual([expect.stringMatching(/^Could not run npm: .*ENOENT/)]);
    expect(installer.start('claude')).toBe(true); // not stuck as running
  });
});
