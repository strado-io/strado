import fsp from 'node:fs/promises';
import { z } from 'zod';
import { createSerial, stateFile, writePrivateFile } from '../stateFiles.js';

// Runners this laptop set up over ssh, keyed by runnerId, so a row can later
// offer "Reinstall over SSH". Where and what only: never a key, a password, or
// anything read off the box. A 0600 ~/.strado JSON; honors STRADO_HOME.
const HostSchema = z.object({
  target: z.string().min(1),
  port: z.number().int().nullable(),
  addedAt: z.string(),
  lastInstallVersion: z.string().nullable(),
}).strict();
const HostsSchema = z.record(z.string(), HostSchema);
export type SshHost = z.infer<typeof HostSchema>;

export function sshHostsPath(): string {
  return stateFile('ssh-hosts.json');
}

export async function readSshHosts(): Promise<Record<string, SshHost>> {
  try {
    return HostsSchema.parse(JSON.parse(await fsp.readFile(sshHostsPath(), 'utf8')));
  } catch {
    return {};
  }
}

const serial = createSerial();

export function recordSshHost(runnerId: string, host: SshHost): Promise<void> {
  return serial(async () => {
    const hosts = await readSshHosts();
    await writePrivateFile(sshHostsPath(), JSON.stringify({ ...hosts, [runnerId]: host }, null, 2));
  });
}
