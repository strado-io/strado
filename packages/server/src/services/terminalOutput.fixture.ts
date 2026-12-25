import type { TerminalManager } from './terminalManager.js';

/** A terminal's output, once it contains `until`. */
export const outputUntil = (mgr: TerminalManager, key: string, until: string) => new Promise<string>((resolve) => {
  let buf = mgr.snapshot(key);
  if (buf.includes(until)) return resolve(buf);
  const unsub = mgr.subscribe(key, (d) => { buf += d; if (buf.includes(until)) { unsub(); resolve(buf); } });
});
