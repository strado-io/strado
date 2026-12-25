import fsp from 'node:fs/promises';
import path from 'node:path';
import { backupBeforeWrite } from './backups.js';

/** One JSON file that many requests change: they take turns, and every write is
 *  backed up and atomic. `read` is the store's own, with its own rule for a
 *  damaged file; `toFile` is what goes on disk for a value. */
export function createJsonStore<S>(filePath: string, read: () => Promise<S>, toFile: (state: S) => unknown = (s) => s) {
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  }

  /** Takes no turn: for `run`, and for a `read` that already has one. */
  async function write(state: S): Promise<void> {
    await backupBeforeWrite(filePath);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(toFile(state), null, 2));
    await fsp.rename(tmp, filePath);
  }

  return {
    write,
    // Never writes the file back: every rewrite is a chance to persist a bad
    // read (the dashboard polls list() continuously).
    view: <T>(fn: (state: S) => T): Promise<T> => inTurn(async () => fn(await read())),
    run: <T>(fn: (state: S) => Promise<{ state: S; result: T }>): Promise<T> => inTurn(async () => {
      const { state, result } = await fn(await read());
      await write(state);
      return result;
    }),
  };
}
