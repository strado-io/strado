import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { profilePath, readProfile, writeProfile } from '../../src/services/profileStore';

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'strado-profile-'));
  process.env.STRADO_HOME = tmp;
});
afterEach(() => {
  delete process.env.STRADO_HOME;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('profileStore', () => {
  it('returns defaults when the file is absent', async () => {
    expect(await readProfile()).toEqual({ fullName: '', callMe: '', telemetryOptOut: false, jarvisLocalOnly: false });
  });

  it('writes a merged profile and reads it back at 0600', async () => {
    const saved = await writeProfile({ fullName: 'Kamlesh Bishnoi', callMe: 'kamlesh' });
    expect(saved).toEqual({ fullName: 'Kamlesh Bishnoi', callMe: 'kamlesh', telemetryOptOut: false, jarvisLocalOnly: false });
    expect(await readProfile()).toEqual(saved);
    const mode = (await fsp.stat(profilePath())).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it('merges a partial patch over existing values', async () => {
    await writeProfile({ fullName: 'Kamlesh Bishnoi', callMe: 'kamlesh' });
    const merged = await writeProfile({ telemetryOptOut: true, jarvisLocalOnly: true });
    expect(merged).toEqual({ fullName: 'Kamlesh Bishnoi', callMe: 'kamlesh', telemetryOptOut: true, jarvisLocalOnly: true });
  });

  it('drops the retired Focus Jarvis settings from a stored profile', async () => {
    await fsp.mkdir(path.dirname(profilePath()), { recursive: true });
    await fsp.writeFile(profilePath(), JSON.stringify({ fullName: 'A', jarvisLocalOnly: true, jarvisWakes: false, jarvisAsk: true }));
    expect(await readProfile()).toEqual({ fullName: 'A', callMe: '', telemetryOptOut: false, jarvisLocalOnly: true });
  });

  it('falls back to defaults on malformed json', async () => {
    await fsp.mkdir(path.dirname(profilePath()), { recursive: true });
    await fsp.writeFile(profilePath(), '{ not json');
    expect(await readProfile()).toEqual({ fullName: '', callMe: '', telemetryOptOut: false, jarvisLocalOnly: false });
  });
});
