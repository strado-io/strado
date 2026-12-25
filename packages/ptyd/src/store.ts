// In-memory session registry + per-session byte ring buffer.
// Buffer is memory-only by design: it survives server restarts (the daemon
// does), not daemon restarts. 2MB: room for the terminal's 10,000-line scrollback.

import type { Pty } from './pty.js';

export interface Session {
  id: string;
  pty: Pty;
  buffer: Buffer[];
  bufferBytes: number;
  /** Asked to close: SIGHUP sent, SIGKILL due. A handoff passes this on. */
  closing?: boolean;
}

const DEFAULT_BUFFER_CAP = 2 * 1024 * 1024;

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly bufferCap: number;

  constructor(opts: { bufferCap?: number } = {}) {
    this.bufferCap = opts.bufferCap ?? DEFAULT_BUFFER_CAP;
  }

  add(id: string, pty: Pty): Session {
    if (this.sessions.has(id)) throw new Error(`session exists: ${id}`);
    const session: Session = { id, pty, buffer: [], bufferBytes: 0 };
    this.sessions.set(id, session);
    return session;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  delete(id: string): void {
    this.sessions.delete(id);
  }

  all(): IterableIterator<Session> {
    return this.sessions.values();
  }

  appendOutput(session: Session, chunk: Buffer): void {
    session.buffer.push(chunk);
    session.bufferBytes += chunk.byteLength;
    while (session.bufferBytes > this.bufferCap && session.buffer.length > 0) {
      const head = session.buffer[0]!;
      const excess = session.bufferBytes - this.bufferCap;
      if (head.byteLength <= excess) {
        session.buffer.shift();
        session.bufferBytes -= head.byteLength;
      } else {
        session.buffer[0] = head.subarray(excess);
        session.bufferBytes -= excess;
      }
    }
  }

  replay(session: Session): Buffer {
    return Buffer.concat(session.buffer);
  }
}
