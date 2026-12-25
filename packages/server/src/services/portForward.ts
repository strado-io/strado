// The desktop half of port forwarding: a loopback TCP listener here, one relay
// WebSocket per accepted connection, raw bytes in between.
//
// One channel per TCP connection, not per request — that's what lets HTTP
// keep-alive survive the tunnel, which is the first mitigation the design names
// for the relay hairpin (median 64 ms to runner-dev via Mumbai).
//
// Runs in its own process (see forwardMain.ts). The local server is deliberately
// NOT the listener: it's the process that enumerates every worktree, and pushing
// dev-server asset traffic through it rebuilds the exact hazard that made
// terminal bytes go direct.
import net from 'node:net';
import { TCP_FORWARD_PATH, TCP_PORT_PARAM } from '@strado/relay/protocol';
import { WebSocket } from 'ws';

export type ForwardCredential = {
  ticket: string;
  /** Origin of the runner through the relay, e.g. https://runner-dev.r.strado.io */
  runnerOrigin: string;
};

export type ForwardListenerOptions = {
  /** Port to reach on the runner's loopback. */
  remotePort: number;
  /** 0 (default) allocates a free port. */
  localPort?: number;
  /**
   * Called per connection. Tickets are reusable within their TTL, so this is
   * expected to hand back a cached one and only re-mint near expiry.
   *
   * Returns the origin alongside the ticket rather than taking it once at
   * construction: the two come from the same response, and a re-mint that
   * changed the origin would otherwise leave every later connection dialing a
   * stale host with a fresh credential.
   */
  getCredential: () => Promise<ForwardCredential>;
  /** No connections for this long → onIdle. 0 disables. */
  idleMs?: number;
  onIdle?: () => void;
  log?: (line: string) => void;
};

export type ForwardListener = {
  localPort: number;
  /** The interface actually bound. Must always be loopback — asserted in tests. */
  bindHost: string;
  /** Connections currently piping, for idle accounting and status. */
  active: () => number;
  close: () => Promise<void>;
};

/** How long a client that ended its side waits on a silent reply. */
const HALF_CLOSED_IDLE_MS = 30_000;

/** Silence long enough to drop a forward, unless the caller says otherwise. */
export const DEFAULT_IDLE_MS = 10 * 60_000;

export function forwardChannelUrl(runnerOrigin: string, remotePort: number, ticket: string): string {
  const url = new URL(TCP_FORWARD_PATH, runnerOrigin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : url.protocol === 'http:' ? 'ws:' : url.protocol;
  url.searchParams.set(TCP_PORT_PARAM, String(remotePort));
  url.searchParams.set('ticket', ticket);
  return url.toString();
}

export async function startForwardListener(opts: ForwardListenerOptions): Promise<ForwardListener> {
  const log = opts.log ?? (() => {});
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
  const sockets = new Set<net.Socket>();
  let closing = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (!idleMs || closing || sockets.size > 0) return;
    idleTimer = setTimeout(() => {
      log(`idle for ${Math.round(idleMs / 1000)}s — closing forward`);
      opts.onIdle?.();
    }, idleMs);
  };

  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    armIdle();
    socket.setNoDelay(true);
    void pipe(socket);
  });

  async function pipe(socket: net.Socket): Promise<void> {
    // Bytes the client sent before the channel was authorized. A browser writes
    // its request line the instant the socket opens, so this is the normal case,
    // not an edge one.
    const pending: Buffer[] = [];
    let ws: WebSocket | null = null;
    let done = false;
    // The client sent something and nothing has come back since.
    let owed = false;

    const finish = (why?: string) => {
      if (done) return;
      done = true;
      if (why) log(why);
      socket.destroySoon(); // once what the runner sent is written
      // Closing with 1000 tells the relay this was orderly; the runner then
      // sends a plain FIN to the dev server rather than a reset.
      try {
        ws?.close(1000);
      } catch {
        /* already closed */
      }
    };

    socket.on('data', (chunk: Buffer) => {
      owed = true;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(chunk, { binary: true });
      else pending.push(chunk);
    });
    socket.on('end', () => {
      // A client may end its side right after the request (`nc -N`) and still
      // read the reply. A browser closing an idle connection looks the same,
      // but is owed nothing.
      if (owed) socket.setTimeout(HALF_CLOSED_IDLE_MS, () => finish());
      else finish();
    });
    socket.on('error', () => finish());
    socket.on('close', () => {
      finish();
      sockets.delete(socket);
      armIdle();
    });

    let credential: ForwardCredential;
    try {
      credential = await opts.getCredential();
    } catch (err) {
      finish(`could not get a socket ticket: ${(err as Error).message}`);
      return;
    }
    if (done) return;

    const url = forwardChannelUrl(credential.runnerOrigin, opts.remotePort, credential.ticket);
    ws = new WebSocket(url);

    ws.on('open', () => {
      for (const chunk of pending) ws!.send(chunk, { binary: true });
      pending.length = 0;
    });
    ws.on('message', (data) => {
      owed = false;
      if (!socket.destroyed) socket.write(data as Buffer);
    });
    ws.on('close', (code, reason) => {
      // 1011 with a reason is the runner refusing or unable to reach the port.
      // Surfacing it beats a browser showing an empty response with no clue.
      const why = String(reason ?? '');
      finish(code === 1011 && why ? `channel closed by the runner: ${why}` : undefined);
    });
    ws.on('error', (err) => finish(`channel error: ${(err as Error).message}`));
  }

  // 127.0.0.1 only, never 0.0.0.0: binding the wildcard would put someone
  // else's dev server on your local network.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.localPort ?? 0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const bound = server.address() as net.AddressInfo;
  const localPort = bound.port;
  log(`listening on ${bound.address}:${localPort} → runner:${opts.remotePort}`);
  armIdle();

  return {
    localPort,
    bindHost: bound.address,
    active: () => sockets.size,
    close: async () => {
      closing = true;
      if (idleTimer) clearTimeout(idleTimer);
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
