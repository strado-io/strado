// The one route from inside a sandbox back to the host server.
//
// Agent hooks report status by POSTing to the server; inside a container the
// host's loopback is unreachable, so the host bind-mounts a unix socket into
// every sandbox (spec.ts's SANDBOX_SOCKET_PATH) and the hooks post to that
// instead. This file is the host end of that socket.
//
// It is NOT the server. A sandboxed agent can write whatever it likes to the
// socket, and the server trusts every loopback caller completely — so the
// socket is only ever a forwarder for the handful of status/event routes
// below. Anything else is answered 403 here and never reaches the app: without
// that, an agent in a sandbox could drive the whole worktree/terminal API on
// the host, which is a sandbox escape by construction.
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { Socket } from 'node:net';
import { RUN_TIMEOUT_MAX_MS } from '../intercomSchema.js';

/** Method + path pairs a sandboxed hook may reach. Every entry answers behind
 * its own bearer token, never the socket's own authority — a hook reports, or
 * (for the intercom) an agent reads/acts only as itself: its own inbox, its
 * own peer list, a peer tab it names. `prefix` entries keep their trailing
 * slash, also on purpose: the match has to land on a segment boundary, or
 * `/api/codexevil` would pass as `/api/codex`. */
export const ALLOW: { method: string; path: string; prefix: boolean }[] = [
  { method: 'POST', path: '/api/claude/status', prefix: false },
  { method: 'POST', path: '/api/codex/', prefix: true },
  { method: 'POST', path: '/api/opencode/', prefix: true },
  { method: 'POST', path: '/api/pi/', prefix: true },
  { method: 'POST', path: '/api/antigravity/', prefix: true },
  // Intercom (step 4): hook delivery + confirm, and the reply hint's send.
  { method: 'POST', path: '/api/intercom/hook', prefix: false },
  { method: 'POST', path: '/api/intercom/hook/confirm', prefix: false },
  // Mission control: a permission request held for the box, and the agent's live tool line.
  { method: 'POST', path: '/api/intercom/hook/permission', prefix: false },
  { method: 'POST', path: '/api/intercom/hook/activity', prefix: false },
  { method: 'POST', path: '/api/intercom/messages', prefix: false },
  // Intercom (step 4b): peers read another tab's turn diary. The only GET on
  // the wall until step 6 added two more below.
  { method: 'GET', path: '/api/intercom/diary', prefix: false },
  // Intercom (step 6): the `strado` CLI (pull, ack, peers) and the shell
  // adapters an agent tab calls from inside its sandbox (run, read).
  { method: 'POST', path: '/api/intercom/pull', prefix: false },
  { method: 'POST', path: '/api/intercom/messages/', prefix: true },
  { method: 'GET', path: '/api/intercom/peers', prefix: false },
  { method: 'POST', path: '/api/intercom/shell/run', prefix: false },
  { method: 'GET', path: '/api/intercom/tabs/', prefix: true },
  // Intercom (step 8): shared tasks and escalations. Workspace-wide by
  // design, so no per-worktree boundary check applies to these rows.
  { method: 'POST', path: '/api/intercom/tasks', prefix: false },
  { method: 'GET', path: '/api/intercom/tasks', prefix: false },
  { method: 'POST', path: '/api/intercom/tasks/', prefix: true },
  { method: 'POST', path: '/api/intercom/escalations', prefix: false },
  { method: 'GET', path: '/api/intercom/escalations/', prefix: true },
  { method: 'POST', path: '/api/intercom/escalations/', prefix: true },
  // App control: spawn/place only inside the caller's own worktree (the
  // routes enforce it); state and agent status are reads. Browser tabs stay
  // host-only — /api/intercom/ui/browser is deliberately absent.
  { method: 'POST', path: '/api/intercom/agents/spawn', prefix: false },
  { method: 'GET', path: '/api/intercom/agents/', prefix: true },
  { method: 'POST', path: '/api/intercom/agents/', prefix: true },
  { method: 'POST', path: '/api/intercom/ui/place', prefix: false },
  { method: 'GET', path: '/api/intercom/ui/state', prefix: false },
  // Unlike status posts, this returns a secret. The request must carry a
  // worktree-scoped HMAC broker token; the forwarded route validates it before
  // minting a one-hour, one-repository GitHub credential.
  { method: 'POST', path: '/api/git/credential', prefix: false },
  // The plan also named POST /api/events. No route answers it — the SSE
  // streams are GETs under /events/ — so allowing it would only pre-open a
  // path for whatever gets mounted there later. test/api/hookAllowlist.test.ts
  // holds both halves of that reasoning against the real app.
];

/** A sandboxed caller must not get to pick the client address the server sees:
 * these are the headers a proxy-trusting server reads it from, and node has
 * already lowercased whatever arrived. */
const STRIPPED = new Set([
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
]);

/** Exported for the tests; the forwarder is the only caller. */
export function isAllowed(method: string | undefined, url: string | undefined): boolean {
  if (url === undefined || !url.startsWith('/')) return false;
  const reqPath = url.split('?')[0] ?? '';
  // The target normalises dot segments and percent escapes; matching before it
  // does would let `/api/codex/../worktrees` through. Hook paths need neither,
  // so both are simply refused rather than normalised here.
  if (reqPath.includes('%') || reqPath.split('/').includes('..')) return false;
  return ALLOW.some(
    (r) => r.method === method && (r.prefix ? reqPath.startsWith(r.path) : reqPath === r.path),
  );
}

/** `process.umask(v)`, or undefined where it is unavailable — node throws for
 * it in a worker thread, and a hardening measure must not be the reason the
 * socket fails to come up. */
function withUmask(mask: number): number | undefined {
  try {
    return process.umask(mask);
  } catch {
    return undefined;
  }
}

/**
 * Listen on `socketPath` and forward allowlisted requests to
 * 127.0.0.1:`targetPort`. Resolves once the socket is listening and 0600;
 * the returned function closes the listener and removes the socket file.
 */
/** How long a held permission request may sit idle (just over Claude's 600s hook timeout). */
const PERMISSION_HOLD_MS = 610_000;
/** The longest a shell command may run before its route answers, plus a margin. */
const SHELL_RUN_HOLD_MS = RUN_TIMEOUT_MAX_MS + 10_000;

export async function startHookSocket(opts: {
  socketPath: string;
  targetPort: number;
  /** How long a connection may sit idle before it is destroyed (default 10s).
   * A seam for the tests — nothing in the app passes it. */
  idleTimeoutMs?: number;
}): Promise<() => Promise<void>> {
  await fsp.mkdir(path.dirname(opts.socketPath), { recursive: true });
  // A crash leaves the socket file behind and bind() would EADDRINUSE on it.
  await fsp.rm(opts.socketPath, { force: true });

  const open = new Set<Socket>();
  const server = http.createServer((req, res) => {
    if (!isAllowed(req.method, req.url)) {
      req.resume(); // drain, or the client waits on a body nobody reads
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end('{"error":{"code":"FORBIDDEN","message":"route not reachable from a sandbox"}}');
      return;
    }
    // A permission request is held open while the agent's own dialog waits
    // for the person (up to Claude's 600s hook limit): it may sit idle longer
    // than any other hook post. A shell command answers only once it settles
    // or hits its own cap.
    if (req.url === '/api/intercom/hook/permission') req.socket.setTimeout(PERMISSION_HOLD_MS);
    if (req.url === '/api/intercom/shell/run') req.socket.setTimeout(SHELL_RUN_HOLD_MS);
    const headers: http.OutgoingHttpHeaders = { host: `127.0.0.1:${opts.targetPort}` };
    for (const [k, v] of Object.entries(req.headers)) {
      if (k !== 'host' && !STRIPPED.has(k)) headers[k] = v;
    }
    const proxied = http.request(
      { host: '127.0.0.1', port: opts.targetPort, method: req.method, path: req.url, headers },
      (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(res);
      },
    );
    proxied.on('error', () => {
      req.resume();
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end('{"error":{"code":"UPSTREAM","message":"server unreachable"}}');
    });
    // The hook went away (Claude cancelled it): let the server see that too,
    // or a held permission request would outlive the dialog that answered it.
    res.on('close', () => { if (!res.writableFinished) proxied.destroy(); });
    req.pipe(proxied);
  });
  server.on('connection', (s) => {
    open.add(s);
    s.on('close', () => open.delete(s));
  });
  // A hook post is milliseconds of work; an agent that opens a connection and
  // then stalls must not get to hold one on the host.
  //
  // setTimeout is the line that does that: it is the only one of the three
  // that actually destroys the socket at the deadline (headersTimeout and
  // requestTimeout were measured NOT closing a stalled connection on node
  // 20–25). The other two stay because they are correct in principle and cost
  // nothing — but they are not the bound.
  const idleMs = opts.idleTimeoutMs ?? 10_000;
  server.setTimeout(idleMs, (s) => s.destroy());
  server.headersTimeout = Math.min(5_000, idleMs);
  server.requestTimeout = idleMs;

  // The chmod below is a beat too late on its own: bind() creates the socket
  // with whatever the process umask allows, and it is connectable in between.
  // umask is process-global, so this is held only across the listen — and it
  // throws inside a worker thread (the test runner), where chmod alone stands.
  const prevMask = withUmask(0o177);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts.socketPath, () => {
        server.removeListener('error', reject);
        // Nothing after boot should be able to take the process down; a hook
        // that dies mid-post must not become an unhandled 'error' event.
        server.on('error', () => {});
        resolve();
      });
    });
  } finally {
    if (prevMask !== undefined) withUmask(prevMask);
  }
  // Only the host user talks to this socket. Rootless podman maps the
  // container's user to that same uid, so 0600 still lets the agent in.
  // (Belt and braces with the umask above — some platforms ignore it here.)
  await fsp.chmod(opts.socketPath, 0o600);

  return async () => {
    for (const s of open) s.destroy(); // else close() waits on keep-alive clients
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fsp.rm(opts.socketPath, { force: true });
  };
}
