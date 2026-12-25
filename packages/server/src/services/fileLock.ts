// One promise chain per (resolved) file, so a write never starts from text that
// another is about to replace. Two surfaces in the same settings.json patched
// concurrently would otherwise both read the original, and the second write
// would drop the first one's key. In memory: this server is the only writer it
// guards. Not re-entrant: taking a key again inside its own work waits forever.
const locks = new Map<string, Promise<unknown>>();

/** `file` is any key; for a config file it comes from `resolveWriteTarget`. */
export async function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(file) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  locks.set(file, tail);
  try {
    return await run;
  } finally {
    if (locks.get(file) === tail) locks.delete(file);
  }
}

/** For tests: how many files have a write queued. */
export const fileLocksHeld = () => locks.size;
