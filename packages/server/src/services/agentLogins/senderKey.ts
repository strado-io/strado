import fsp from 'node:fs/promises';
import { z } from 'zod';
import { generateSenderKey } from './seal.js';
import { createPrivateFile, createSerial, stateFile, writePrivateFile } from '../stateFiles.js';

// This laptop's Ed25519 identity: every sealed bundle is signed with it, and a
// runner pins the first one it sees, so only this laptop can push logins there.
// Made once and never replaced: a new key would make every runner refuse us.
// A 0600 ~/.strado JSON; honors STRADO_HOME.
const KeySchema = z.object({ publicKey: z.string().min(1), privateKey: z.string().min(1) });
export type SenderKey = z.infer<typeof KeySchema>;

export function senderKeyPath(): string {
  return stateFile('agent-login-sender.key');
}

async function read(file: string): Promise<SenderKey> {
  try {
    return KeySchema.parse(JSON.parse(await fsp.readFile(file, 'utf8')));
  } catch {
    throw new Error('sender key unreadable');
  }
}

export async function loadSenderKey(): Promise<SenderKey> {
  const file = senderKeyPath();
  try {
    await fsp.access(file);
    return await read(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await createPrivateFile(file, JSON.stringify(generateSenderKey()));
  return read(file);
}

const serial = createSerial();
let lastIssuedAt = 0;
/** ms epoch, strictly increasing, or the runner takes the sync for a replay:
 *  two in the same millisecond, or, since the last one is kept on disk, one
 *  after the laptop's clock was moved back. */
export function nextIssuedAt(): Promise<number> {
  return serial(async () => {
    const file = stateFile('agent-login-issued.json');
    const stored = await fsp.readFile(file, 'utf8').then((raw) => Number(JSON.parse(raw).lastIssuedAt) || 0).catch(() => 0);
    lastIssuedAt = Math.max(Date.now(), lastIssuedAt + 1, stored + 1);
    // Best-effort: without it only a clock moved back can still be refused.
    await writePrivateFile(file, JSON.stringify({ lastIssuedAt })).catch(() => {});
    return lastIssuedAt;
  });
}
