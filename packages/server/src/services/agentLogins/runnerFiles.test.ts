import fsp from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadOrCreateBoxKey, runnerBoxKeyPath } from './runnerKey.js';
import { readRunnerAgentLogins, runnerAgentLoginsPath } from './runnerStore.js';
import { useTempStradoHome } from '../tempStradoHome.fixture.js';

const home = useTempStradoHome();
afterEach(() => { vi.restoreAllMocks(); });

describe('runner box key', () => {
  it('a crash while it is first written leaves nothing at its path, so the next start makes one', async () => {
    const real = fsp.writeFile;
    vi.spyOn(fsp, 'writeFile').mockImplementationOnce(async (file, _data, opts) => {
      await real(file, '{"publicKey":', opts);
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    });
    await expect(loadOrCreateBoxKey()).rejects.toThrow('runner box key unwritable');
    const key = await loadOrCreateBoxKey();
    expect(key.fingerprint).toBeTruthy();
    expect((await fsp.stat(runnerBoxKeyPath())).mode & 0o777).toBe(0o600);
    expect(await fsp.readdir(home.path)).toEqual(['runner-box.key']);
  });
});

describe('runner login store', () => {
  it('is empty when absent', async () => {
    expect(await readRunnerAgentLogins()).toEqual({});
  });

  it('a failed read is an error, so no writer can take it for an empty store', async () => {
    await fsp.writeFile(runnerAgentLoginsPath(), JSON.stringify({ claudeToken: 'sk-ant-oat01-x' }));
    vi.spyOn(fsp, 'readFile').mockRejectedValueOnce(Object.assign(new Error('too many open files'), { code: 'EMFILE' }));
    await expect(readRunnerAgentLogins()).rejects.toThrow('runner login store unreadable');
    expect((await readRunnerAgentLogins()).claudeToken).toBe('sk-ant-oat01-x');
  });
});
