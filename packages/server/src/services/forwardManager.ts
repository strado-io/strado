// Tracks the strado-forward children.
//
// One child per (runner, remote port). The children hold the local listeners;
// this only knows about them, so dev-server asset traffic never touches the
// process that enumerates every worktree.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Forward = {
  runnerId: string;
  remotePort: number;
  localPort: number;
  /** Local origin to hand a browser, the preview view, or the MCP. */
  url: string;
  startedAt: string;
};

// Deliberately no "unreachable" flag. A runner going away kills the channels,
// not the listener: the child keeps its local port bound and connections start
// working again when the tunnel comes back. That is exactly the stability the
// design asks for — a local port that changed across a reconnect would break an
// open browser tab. Whether the runner is up is already the runners list's job.

export type ForwardManager = {
  open(runnerId: string, remotePort: number): Promise<Forward>;
  list(runnerId?: string): Forward[];
  close(runnerId: string, remotePort: number): Promise<void>;
  closeAll(): Promise<void>;
};

export type SpawnForward = (args: string[]) => ChildProcess;

export type ForwardManagerOptions = {
  /** Origin the child calls back on for its own socket ticket. */
  serverOrigin: () => string;
  log?: (line: string) => void;
  idleMs?: number;
  /** Test seam. */
  spawnForward?: SpawnForward;
};

/** How long to wait for the child to report the port it bound. */
const LISTEN_TIMEOUT_MS = 10_000;

/**
 * The bundled child script. Mirrors resolvePtydScript in app.ts: packaged builds
 * put it beside the server bundle, the repo has it under dist.
 */
export function resolveForwardScript(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'forward.js'), // packaged: beside server.js
    path.resolve(here, '../forwardMain.js'), // repo: packages/server/dist
    // dev (tsx runs src/ directly): the compiled bundle still lives in dist
    path.resolve(here, '../../dist/forwardMain.js'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(`strado-forward bundle not found (looked at ${candidates.join(', ')})`);
}

const keyOf = (runnerId: string, remotePort: number) => `${runnerId}\0${remotePort}`;

export function createForwardManager(opts: ForwardManagerOptions): ForwardManager {
  const log = opts.log ?? (() => {});
  const entries = new Map<string, { forward: Forward; child: ChildProcess }>();
  // Concurrent opens for the same key must not race into two children each
  // holding a local port.
  const opening = new Map<string, Promise<Forward>>();
  // Their children, until they report a port: a close must reach these too.
  const starting = new Map<string, ChildProcess>();

  const spawnForward: SpawnForward =
    opts.spawnForward ??
    ((args) => spawn(process.execPath, [resolveForwardScript(), ...args], { stdio: ['pipe', 'pipe', 'pipe'] }));

  async function start(runnerId: string, remotePort: number): Promise<Forward> {
    const args = [
      '--runner',
      runnerId,
      '--remote-port',
      String(remotePort),
      '--server',
      opts.serverOrigin(),
    ];
    if (opts.idleMs !== undefined) args.push('--idle-ms', String(opts.idleMs));

    const child = spawnForward(args);
    const key = keyOf(runnerId, remotePort);
    starting.set(key, child);

    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      // Kept for the failure message: the child's own diagnosis ("cannot reach
      // the local server for a ticket") is far better than "exited with 1".
      stderr = `${stderr}${chunk}`.slice(-4000);
      for (const line of chunk.split('\n')) if (line.trim()) log(line.trim());
    });

    const localPort = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`forward for ${runnerId}:${remotePort} did not start within ${LISTEN_TIMEOUT_MS}ms`));
      }, LISTEN_TIMEOUT_MS);
      let buffered = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        buffered += chunk;
        // stdout is a line protocol and a chunk can split a line anywhere.
        let nl = buffered.indexOf('\n');
        while (nl !== -1) {
          const line = buffered.slice(0, nl).trim();
          buffered = buffered.slice(nl + 1);
          nl = buffered.indexOf('\n');
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as { type?: string; localPort?: number };
            if (msg.type === 'listening' && typeof msg.localPort === 'number') {
              clearTimeout(timer);
              resolve(msg.localPort);
            } else if (msg.type === 'idle') {
              log(`forward ${runnerId}:${remotePort} idle — closing`);
            }
          } catch {
            log(`forward ${runnerId}:${remotePort} said something unparseable: ${line.slice(0, 200)}`);
          }
        }
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        // Whether this is a startup failure or a later idle exit, the entry must
        // go: the local port is no longer held, and a stale row would show the
        // user a mapping that silently refuses connections.
        //
        // Only if the entry is still OURS — a close-then-reopen can put a new
        // child under this key before the old one's exit lands, and deleting
        // then would orphan a live listener.
        if (entries.get(key)?.child === child) entries.delete(key);
        const why = stderr.trim().split('\n').pop() || `exit code ${code ?? 'null'}`;
        reject(new Error(why));
      });
    });

    const forward: Forward = {
      runnerId,
      remotePort,
      localPort,
      url: `http://127.0.0.1:${localPort}`,
      startedAt: new Date().toISOString(),
    };
    entries.set(key, { forward, child });
    log(`forward open: 127.0.0.1:${localPort} → ${runnerId}:${remotePort}`);
    return forward;
  }

  return {
    async open(runnerId, remotePort) {
      const key = keyOf(runnerId, remotePort);
      const existing = entries.get(key);
      // Idempotent: opening the same hub twice must reuse the local port, or an
      // already-open browser tab would start pointing at nothing.
      if (existing) return existing.forward;
      const inFlight = opening.get(key);
      if (inFlight) return inFlight;
      const p = start(runnerId, remotePort).finally(() => {
        opening.delete(key);
        starting.delete(key);
      });
      opening.set(key, p);
      return p;
    },

    list(runnerId) {
      return [...entries.values()]
        .map((e) => e.forward)
        .filter((f) => !runnerId || f.runnerId === runnerId);
    },

    async close(runnerId, remotePort) {
      const key = keyOf(runnerId, remotePort);
      const child = entries.get(key)?.child ?? starting.get(key);
      if (!child) return;
      entries.delete(key);
      await stopChild(child);
    },

    async closeAll() {
      const all = [...[...entries.values()].map((e) => e.child), ...starting.values()];
      entries.clear();
      await Promise.all(all.map(stopChild));
    },
  };
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}
