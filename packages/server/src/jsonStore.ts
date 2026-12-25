import { backupBeforeWrite } from './backups.js';
import { createSerial, writeFileAtomic } from './services/stateFiles.js';

/** One JSON file that many requests change: they take turns, and every write is
 *  backed up and atomic. `read` is the store's own, with its own rule for a
 *  damaged file; `toFile` is what goes on disk for a value. */
export function createJsonStore<S>(filePath: string, read: () => Promise<S>, toFile: (state: S) => unknown = (s) => s) {
  const inTurn = createSerial();

  return {
    // Never writes the file back: every rewrite is a chance to persist a bad
    // read (the dashboard polls list() continuously).
    view: <T>(fn: (state: S) => T): Promise<T> => inTurn(async () => fn(await read())),
    run: <T>(fn: (state: S) => Promise<{ state: S; result: T }>): Promise<T> => inTurn(async () => {
      const { state, result } = await fn(await read());
      await backupBeforeWrite(filePath);
      await writeFileAtomic(filePath, JSON.stringify(toFile(state), null, 2));
      return result;
    }),
  };
}
