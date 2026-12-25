import http from 'node:http';
import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TunnelClient, resolveProxyUrl } from '../src/client.js';
import { CLOSE_BAD_VERSION, CLOSE_SILENCE, CONNECT_TIMEOUT_MS, WATCHDOG_INTERVAL_MS } from '../src/protocol.js';

function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - start > ms) return reject(new Error('waitFor timeout'));
      setTimeout(tick, 15);
    };
    tick();
  });
}

describe('TunnelClient close handling', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length) await cleanups.pop()?.();
  });

  async function startFakeRelay(onConnection: (ws: import('ws').WebSocket, req: http.IncomingMessage) => void) {
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    wss.on('connection', onConnection);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    cleanups.push(
      () =>
        new Promise<void>((r) => {
          wss.close();
          server.close(() => r());
        }),
    );
    return port;
  }

  it('logs close code/reason and backs off 60s on 1008 (credential rejected)', async () => {
    const port = await startFakeRelay((ws) => {
      ws.close(1008, 'Unauthorized');
    });
    const logs: string[] = [];
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const client = new TunnelClient({
      relayUrl: `ws://127.0.0.1:${port}`,
      runnerId: 'r1',
      token: 'tok',
      accessKey: 'key',
      localPort: 7777,
      log: (l) => logs.push(l),
    });
    cleanups.push(() => client.stop());
    client.start();

    await waitFor(() => logs.some((l) => l.includes('credential rejected')));
    expect(logs.some((l) => l.includes('tunnel closed 1008 Unauthorized'))).toBe(true);
    expect(logs.some((l) => l.includes('credential rejected — re-pair or check revocation'))).toBe(true);
    expect(setTimeoutSpy.mock.calls.some((call) => call[1] === 60_000)).toBe(true);
  });

  it('logs update hint and backs off 5 min on CLOSE_BAD_VERSION (4003)', async () => {
    const port = await startFakeRelay((ws) => {
      ws.close(CLOSE_BAD_VERSION, 'Unsupported protocol version');
    });
    const logs: string[] = [];
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const client = new TunnelClient({
      relayUrl: `ws://127.0.0.1:${port}`,
      runnerId: 'r1',
      token: 'tok',
      accessKey: 'key',
      localPort: 7777,
      log: (l) => logs.push(l),
    });
    cleanups.push(() => client.stop());
    client.start();

    await waitFor(() => logs.some((l) => l.includes('strado-runner update')));
    expect(logs.some((l) => l.includes('tunnel closed 4003 Unsupported protocol version'))).toBe(true);
    expect(logs.some((l) => l.includes('relay requires a newer runner — run strado-runner update'))).toBe(true);
    expect(setTimeoutSpy.mock.calls.some((call) => call[1] === 5 * 60_000)).toBe(true);
  });

  it('closes with CLOSE_SILENCE when hello-ack does not arrive within CONNECT_TIMEOUT_MS after open', async () => {
    let serverSawCloseCode = 0;
    let openedOnServer = false;
    const port = await startFakeRelay((ws) => {
      openedOnServer = true;
      ws.on('close', (code) => {
        serverSawCloseCode = code;
      });
    });

    const realSetTimeout = globalThis.setTimeout;
    const connectTimeouts: Array<() => void> = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms === CONNECT_TIMEOUT_MS) {
        connectTimeouts.push(() => fn(...args));
      }
      return realSetTimeout(fn, ms, ...args);
    }) as typeof setTimeout);

    const client = new TunnelClient({
      relayUrl: `ws://127.0.0.1:${port}`,
      runnerId: 'r1',
      token: 'tok',
      accessKey: 'key',
      localPort: 7777,
      log: () => {},
    });
    cleanups.push(() => client.stop());
    client.start();

    await waitFor(() => openedOnServer && connectTimeouts.length >= 2);
    // The second CONNECT_TIMEOUT_MS timer is the hello-ack deadline registered on 'open'.
    connectTimeouts[1]!();
    await waitFor(() => serverSawCloseCode !== 0);
    expect(serverSawCloseCode).toBe(CLOSE_SILENCE);
  });

  it('stop() ends the silence watchdog', async () => {
    const port = await startFakeRelay((ws) => {
      ws.on('message', () => ws.send(JSON.stringify({ type: 'hello-ack', v: 1 })));
    });
    let connected = false;
    const watchdogs: unknown[] = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      const t = realSetInterval(fn, ms);
      if (ms === WATCHDOG_INTERVAL_MS) watchdogs.push(t);
      return t;
    }) as typeof setInterval);
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const client = new TunnelClient({
      relayUrl: `ws://127.0.0.1:${port}`,
      runnerId: 'r1',
      token: 'tok',
      accessKey: 'key',
      localPort: 7777,
      log: () => {},
      onStatusChange: (s) => { connected = s === 'connected'; },
    });
    cleanups.push(() => client.stop());
    client.start();
    await waitFor(() => connected);
    client.stop();
    expect(watchdogs).toHaveLength(1);
    expect(cleared).toHaveBeenCalledWith(watchdogs[0]);
  });

  it('routes the tunnel WebSocket through HttpsProxyAgent when HTTPS_PROXY/HTTP_PROXY (or lowercase) is set', async () => {
    const url = new URL('wss://relay.example');
    expect(resolveProxyUrl(url, { HTTPS_PROXY: 'http://p1:8080' })).toBe('http://p1:8080');
    expect(resolveProxyUrl(url, { https_proxy: 'http://p2:8080' })).toBe('http://p2:8080');
    expect(resolveProxyUrl(url, { HTTP_PROXY: 'http://p3:8080' })).toBe('http://p3:8080');
    expect(resolveProxyUrl(url, { http_proxy: 'http://p4:8080' })).toBe('http://p4:8080');

    let proxyConnectTarget = '';
    const proxyServer = http.createServer();
    proxyServer.on('connect', (req, clientSocket) => {
      proxyConnectTarget = req.url ?? '';
      clientSocket.destroy();
    });
    await new Promise<void>((r) => proxyServer.listen(0, '127.0.0.1', () => r()));
    const proxyPort = (proxyServer.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((r) => proxyServer.close(() => r())));

    const prev = process.env.https_proxy;
    process.env.https_proxy = `http://127.0.0.1:${proxyPort}`;
    cleanups.push(() => {
      if (prev === undefined) delete process.env.https_proxy;
      else process.env.https_proxy = prev;
    });

    const client = new TunnelClient({
      relayUrl: 'wss://relay.example:8443',
      runnerId: 'r1',
      token: 'tok',
      accessKey: 'key',
      localPort: 7777,
      log: () => {},
    });
    cleanups.push(() => client.stop());
    client.start();

    await waitFor(() => proxyConnectTarget !== '');
    expect(proxyConnectTarget).toBe('relay.example:8443');
  });
});

describe('resolveProxyUrl and NO_PROXY', () => {
  const via = (url: string, noProxy?: string) =>
    resolveProxyUrl(new URL(url), { HTTPS_PROXY: 'http://p:8080', NO_PROXY: noProxy }) !== undefined;

  it('dials a relay listed in NO_PROXY directly, like the fetches do', () => {
    expect(via('wss://relay.corp', 'other.corp, relay.corp')).toBe(false);
    expect(via('wss://relay.corp', 'RELAY.corp:443')).toBe(false);
    expect(via('wss://relay.corp', '.corp')).toBe(false);
    expect(via('wss://relay.corp', '*.corp')).toBe(false);
    expect(via('wss://relay.corp', '*')).toBe(false);
    expect(via('wss://relay.corp', 'relay.corp:8443')).toBe(true);
    expect(via('wss://relay.corp', 'corp')).toBe(true);
    expect(via('wss://relay.corp')).toBe(true);
  });

  it('never proxies loopback', () => {
    expect(via('ws://127.0.0.1:8791')).toBe(false);
    expect(via('ws://localhost:8791')).toBe(false);
    expect(via('ws://[::1]:8791')).toBe(false);
  });
});

describe('waitForDrain', () => {
  it('waits until the socket is under the low-water mark, and gives up when it closes', async () => {
    const { waitForDrain } = await import('../src/client.js');
    const ws = { bufferedAmount: 10_000, readyState: 1 };
    let drained = false;
    const p = waitForDrain(ws, 1_000, 5).then(() => { drained = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(drained).toBe(false);
    ws.bufferedAmount = 500;
    await p;
    expect(drained).toBe(true);
    const closing = { bufferedAmount: 10_000, readyState: 2 };
    await waitForDrain(closing, 1_000, 5); // resolves: nothing will drain a closing socket
  });
});
