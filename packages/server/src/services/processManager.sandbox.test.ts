import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../events/bus.js';
import { processTree } from './externalProcess.js';
import { createProcessManager } from './processManager.js';
import { createTerminalManager, runKey } from './terminalManager.js';

// A sandboxed run is in a terminal whose process on the host is only the
// exec client. Stop has to go by the pid the command recorded in there.
describe('a sandboxed run in a terminal', () => {
  const KEY = '/path/sbx';
  let tmp: string;
  const term = createTerminalManager();
  afterEach(async () => {
    term.killUnder('/');
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const launch = async (stopInside: (pidFile: string, signal: 'TERM' | 'KILL') => Promise<void>) => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'proc-sbx-'));
    const proc = createProcessManager(createEventBus(), () => term, undefined, {
      pidFile: () => path.join(tmp, 'run.pid'),
      stopInside: (_cwd, pidFile, signal) => stopInside(pidFile, signal),
    });
    await proc.start({
      key: KEY, cwd: tmp, command: '/bin/sh', args: ['-c', 'echo up; sleep 60; true'], env: {}, port: 4321,
      shell: { file: '/bin/sh', args: [] },
    });
    return proc;
  };

  it('Stop signals the recorded process, and the tab stays as a shell', async () => {
    const signals: string[] = [];
    const proc = await launch(async (pidFile, signal) => {
      signals.push(signal);
      for (const pid of await processTree(Number(await fs.readFile(pidFile, 'utf8')))) process.kill(pid, `SIG${signal}`);
    });
    await vi.waitFor(() => expect(proc.snapshot(KEY)).toContain('up'));
    await proc.stop(KEY);
    expect(signals).toEqual(['TERM']);
    expect(proc.status(KEY).status).toBe('stopped');
    expect(term.status(runKey(KEY)).status).toBe('running');
  });

  it('Stop still ends when the container cannot be reached', async () => {
    const proc = await launch(async () => { throw new Error('no such container'); });
    await vi.waitFor(() => expect(proc.snapshot(KEY)).toContain('up'));
    await proc.stop(KEY);
    expect(proc.status(KEY).status).toBe('stopped');
  }, 15_000);
});
