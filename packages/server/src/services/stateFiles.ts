// Files in Strado's own folder: where they are, and the ways they are written.
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

/** A path under ~/.strado, or under STRADO_HOME. Read on every call: the dev
 *  profile and the tests set it after this module loads. */
export function stateFile(...parts: string[]): string {
  return path.join(process.env.STRADO_HOME || path.join(os.homedir(), '.strado'), ...parts);
}

/** Written whole to a fresh temp file, then put in place by `commit`. */
async function viaTemp(file: string, data: string, mode: number | undefined, commit: (tmp: string) => Promise<void>): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmp, data, { mode, flag: 'wx' });
    if (mode !== undefined) await fsp.chmod(tmp, mode); // past the umask
    await commit(tmp);
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

/** Atomic: a crash never leaves half a file. */
export const writeFileAtomic = (file: string, data: string, mode?: number): Promise<void> =>
  viaTemp(file, data, mode, (tmp) => fsp.rename(tmp, file));

/** Owner-only, and an older loose mode never survives. */
export const writePrivateFile = (file: string, data: string): Promise<void> => writeFileAtomic(file, data, 0o600);

/** A private file made once and never replaced: linking fails if another
 *  writer got there first, and nobody ever reads a half-written one. */
export const createPrivateFile = (file: string, data: string): Promise<void> =>
  viaTemp(file, data, 0o600, (tmp) => fsp.link(tmp, file).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  }));

/** One secret in its own private JSON file, `{ [field]: secret }`. */
export function secretFile(name: string, field: string) {
  const file = () => stateFile(name);
  return {
    path: file,
    async read(): Promise<string | null> {
      try {
        return z.string().min(1).parse(JSON.parse(await fsp.readFile(file(), 'utf8'))[field]);
      } catch {
        return null;
      }
    },
    /** Passing null (or a blank string) clears it. */
    async write(secret: string | null): Promise<void> {
      const trimmed = secret?.trim();
      if (trimmed) await writePrivateFile(file(), JSON.stringify({ [field]: trimmed }, null, 2));
      else await fsp.rm(file(), { force: true });
    },
  };
}

/** Runs what it is given one at a time, for a read-modify-write of one file. */
export function createSerial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
}
