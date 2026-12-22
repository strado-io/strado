import { exec } from '../shell.js';
import { defaultShell } from './platform.js';

/** A "no" is asked again after this long: the program may be installed or
 * upgraded while the server runs. A "yes" is kept. */
export const FLAG_RECHECK_MS = 10 * 60_000;

/** Whether an installed program has a flag, read from its `--help` through a
 * login shell (the person's PATH). A failed probe (not installed yet, a slow
 * shell) means "no" for this launch but is not remembered, so a launch never
 * breaks on a flag the program does not know and a later one still gets it. */
export function createFlagProbe(helpCommand: string, flag: RegExp) {
  let asked: Promise<boolean> | undefined;
  let known = false;
  let checkedAt = 0;
  const defaultRun = async (): Promise<string> => {
    const r = await exec(defaultShell(), ['-l', '-c', helpCommand], { timeoutMs: 10_000 });
    return `${r.stdout ?? ''}${r.stderr ?? ''}`;
  };
  return {
    probe(run: () => Promise<string> = defaultRun, now: () => number = Date.now): Promise<boolean> {
      if (asked && !known && now() - checkedAt >= FLAG_RECHECK_MS) asked = undefined;
      if (!asked) {
        checkedAt = now();
        const mine: Promise<boolean> = run().then(
          (help) => flag.test(help),
          () => { if (asked === mine) asked = undefined; return false; },
        ).then((ok) => (known = ok));
        asked = mine;
      }
      return asked;
    },
    /** The settled answer (false until it has run). */
    known: (): boolean => known,
    /** Tests only. */
    reset(): void { asked = undefined; known = false; checkedAt = 0; },
  };
}
