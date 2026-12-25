import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { writePrivateFile } from '../stateFiles.js';
import { agentLoginsPath, readClaudeToken, writeClaudeToken } from './store.js';
import { useTempStradoHome } from '../tempStradoHome.fixture.js';

const home = useTempStradoHome();

describe('claude token store', () => {
  it('round-trips a token under STRADO_HOME and returns null when absent', async () => {
    expect(await readClaudeToken()).toBeNull();
    await writeClaudeToken('sk-ant-oat01-secret');
    expect(await readClaudeToken()).toBe('sk-ant-oat01-secret');
    expect(agentLoginsPath()).toBe(path.join(home.path, 'agent-logins.json'));
  });

  it('trims a pasted token', async () => {
    await writeClaudeToken('  sk-ant-oat01-secret\n');
    expect(await readClaudeToken()).toBe('sk-ant-oat01-secret');
  });

  it('null or blank clears it', async () => {
    await writeClaudeToken('sk-ant-oat01-secret');
    await writeClaudeToken(null);
    expect(await readClaudeToken()).toBeNull();
    await writeClaudeToken('sk-ant-oat01-secret');
    await writeClaudeToken('  ');
    expect(await readClaudeToken()).toBeNull();
  });

  it('a corrupt file reads as no token', async () => {
    await fsp.writeFile(agentLoginsPath(), '{nope');
    expect(await readClaudeToken()).toBeNull();
  });
});

describe('claude token store: hardening', () => {
  it('a loose existing file is tightened to 600 and no temp file is left', async () => {
    await fsp.writeFile(agentLoginsPath(), '{}');
    await fsp.chmod(agentLoginsPath(), 0o644);
    await writeClaudeToken('sk-ant-oat01-secret');
    expect((await fsp.stat(agentLoginsPath())).mode & 0o777).toBe(0o600);
    expect(await fsp.readdir(home.path)).toEqual(['agent-logins.json']);
  });
});

describe('writePrivateFile', () => {
  it('writes 600 via tmp + rename', async () => {
    const f = path.join(home.path, 'x.json');
    await writePrivateFile(f, 'a');
    await writePrivateFile(f, 'b');
    expect(await fsp.readFile(f, 'utf8')).toBe('b');
    expect((await fsp.stat(f)).mode & 0o777).toBe(0o600);
    expect(await fsp.readdir(home.path)).toEqual(['x.json']);
  });
});
