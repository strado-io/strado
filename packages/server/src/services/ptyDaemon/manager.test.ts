import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { createDaemonTerminalManager } from './manager.js';
import { releasePtyDaemon } from './supervisor.js';
import type { TerminalManager } from '../terminalManager.js';
import headlessPkg from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';

const here = path.dirname(fileURLToPath(import.meta.url));
const daemonScript = path.resolve(here, '../../../../ptyd/dist/ptyd.cjs');

let stateDir: string;
let manager: TerminalManager & { destroy(): void };

beforeEach(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptyd-mgr-'));
  manager = await createDaemonTerminalManager({ stateDir, daemonScript });
});

afterEach(() => {
  manager.destroy();
  // Boots the launchd job out where there is one (macOS), so a dead test
  // daemon never lingers as a loaded job in the user's launchd domain.
  releasePtyDaemon(stateDir);
  const manifest = path.join(stateDir, 'ptyd', 'manifest.json');
  if (fs.existsSync(manifest)) {
    const { pid } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
  }
  fs.rmSync(stateDir, { recursive: true, force: true });
});

const shSpec = { file: '/bin/sh', args: ['-c', 'printf ready; cat'] };

async function vwait(cond: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('vwait timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('DaemonTerminalManager', () => {
  it('ensure spawns; snapshot/subscribe/status work like the in-process manager', async () => {
    const key = '/tmp\0shell';
    const info = await manager.ensure(key, '/tmp', shSpec);
    expect(info.status).toBe('running');
    expect(info.pid).toBeGreaterThan(0);
    await vwait(() => manager.snapshot(key).includes('ready'));
    const got: string[] = [];
    const unsub = manager.subscribe(key, (d) => got.push(d));
    manager.write(key, 'hello\n');
    await vwait(() => got.join('').includes('hello'));
    unsub();
    expect(manager.status(key).status).toBe('running');
    expect(manager.liveSessions()).toEqual([{ path: '/tmp', mode: 'shell', id: '1' }]);
  }, 15000);

  it('snapshot re-asserts SGR mouse encoding (1006) that addon-serialize drops', async () => {
    // A reattached mouse TUI (opencode) still expects the SGR-encoded reports it
    // enabled at startup; addon-serialize restores tracking but not encoding, so
    // snapshot() must add it back or clicks/scroll break after a tab switch.
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    // `cat` echoes this back, so the server emulator records drag tracking + SGR.
    // Trailing newline flushes the pty's canonical-mode line buffer.
    manager.write(key, '\x1b[?1002h\x1b[?1006h\n');
    await vwait(() => manager.snapshot(key).includes('\x1b[?1006h'));
    expect(manager.snapshot(key)).toContain('\x1b[?1006h');
  }, 15000);

  it('a resize to the size the session has is dropped: no ptyd round trip, no reflow, no SIGWINCH', async () => {
    manager.destroy();
    let emuResizes = 0;
    manager = await createDaemonTerminalManager({
      stateDir,
      daemonScript,
      makeEmulator: (cols, rows) => {
        const emu = new headlessPkg.Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
        const serialize = new serializePkg.SerializeAddon();
        emu.loadAddon(serialize);
        const resize = emu.resize.bind(emu);
        emu.resize = (c: number, r: number) => { emuResizes++; resize(c, r); };
        return { emu, serialize };
      },
    });
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', { file: '/bin/sh', args: ['-c', 'trap "printf W" WINCH; printf R; while :; do sleep 0.05; done'] }, { cols: 80, rows: 24 });
    const got: string[] = [];
    const unsub = manager.subscribe(key, (d) => got.push(d));
    await vwait(() => manager.snapshot(key).includes('R'));
    const winches = () => (got.join('').match(/W/g) ?? []).length;
    // A layout frame re-sending the size: ~20 of these per sidebar slide.
    for (let i = 0; i < 20; i++) manager.resize(key, 80, 24);
    await new Promise((r) => setTimeout(r, 300));
    expect(emuResizes).toBe(0);
    expect(winches()).toBe(0);
    manager.resize(key, 100, 30);
    await vwait(() => winches() === 1);
    expect(emuResizes).toBe(1);
    for (let i = 0; i < 20; i++) manager.resize(key, 100, 30);
    await new Promise((r) => setTimeout(r, 300));
    expect(emuResizes).toBe(1);
    expect(winches()).toBe(1);
    unsub();
    manager.kill(key);
  }, 20000);

  it('ensure is idempotent on a live session', async () => {
    const key = '/tmp\0shell';
    const a = await manager.ensure(key, '/tmp', shSpec);
    const b = await manager.ensure(key, '/tmp', shSpec);
    expect(b.pid).toBe(a.pid);
  }, 15000);

  it('kill ends the session; onExit fires; status flips to exited', async () => {
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    let exit: number | null | undefined;
    manager.onExit(key, (code) => { exit = code; });
    manager.kill(key);
    await vwait(() => exit !== undefined);
    expect(manager.status(key).status).toBe('exited');
    expect(manager.liveSessions()).toEqual([]);
  }, 15000);

  it('a second manager (server restart) adopts sessions with replayed buffers', async () => {
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    manager.destroy(); // server "dies" — daemon keeps running

    const manager2 = await createDaemonTerminalManager({ stateDir, daemonScript });
    try {
      await vwait(() => manager2.liveSessions().length === 1);
      expect(manager2.liveSessions()).toEqual([{ path: '/tmp', mode: 'shell', id: '1' }]);
      await vwait(() => manager2.snapshot(key).includes('ready')); // replay refilled the mirror
      expect(manager2.status(key).status).toBe('running');
      // and it's still interactive
      const got: string[] = [];
      manager2.subscribe(key, (d) => got.push(d));
      manager2.write(key, 'alive\n');
      await vwait(() => got.join('').includes('alive'));
    } finally {
      manager2.kill(key);
      manager2.destroy();
    }
  }, 20000);

  it('killUnder closes every session whose key path is under the prefix', async () => {
    await manager.ensure('/tmp/a\0shell', '/tmp', shSpec);
    await manager.ensure('/tmp/a\0codex', '/tmp', shSpec);
    await manager.ensure('/tmp/b\0shell', '/tmp', shSpec);
    manager.killUnder('/tmp/a');
    await vwait(() => manager.liveSessions().length === 1);
    expect(manager.liveSessions()).toEqual([{ path: '/tmp/b', mode: 'shell', id: '1' }]);
  }, 15000);

  it('decodes multibyte UTF-8 split across output chunks', async () => {
    const key = '/tmp\0shell';
    // printf the two bytes of 'é' with a flush-forcing sleep between them
    await manager.ensure(key, '/tmp', {
      file: '/bin/sh',
      args: ['-c', "printf '\\303'; sleep 0.2; printf '\\251'; sleep 30"],
    });
    await vwait(() => manager.snapshot(key).includes('é'));
    expect(manager.snapshot(key)).not.toContain('�');
    manager.kill(key);
  }, 15000);

  it('concurrent ensure() calls for the same key share one open', async () => {
    const key = '/tmp\0shell:9';
    const [a, b] = await Promise.all([
      manager.ensure(key, '/tmp', shSpec),
      manager.ensure(key, '/tmp', shSpec),
    ]);
    expect(a.pid).toBeGreaterThan(0);
    expect(b.pid).toBe(a.pid);
    manager.kill(key);
  }, 15000);

  it('merges extraEnv over sessionEnv for the spawned process', async () => {
    const withExtra = await createDaemonTerminalManager({
      stateDir,
      daemonScript,
      extraEnv: () => ({ STRADO_AGENT_ID: 'x' }),
    });
    const key = '/tmp/extraenv\0shell';
    try {
      await withExtra.ensure(key, '/tmp', {
        file: '/bin/sh',
        args: ['-c', 'echo "$STRADO_AGENT_ID"; sleep 5'],
      });
      await vwait(() => withExtra.snapshot(key).includes('x'));
      expect(withExtra.snapshot(key)).toContain('x');
    } finally {
      withExtra.kill(key);
      withExtra.destroy();
    }
  }, 15000);

  it('routes both the built-in spec and an override through wrapSpec', async () => {
    // Same contract as the in-process manager: the sandbox wrapper must see
    // the mode-specific override specs (shell/codex/opencode), not just the
    // default one, or a sandboxed worktree gets an unsandboxed codex session.
    const seen: { cwd: string; spec: { file: string; args: string[] } }[] = [];
    const wrapped = await createDaemonTerminalManager({
      stateDir,
      daemonScript,
      buildSpec: () => ({ file: '/bin/sh', args: ['-c', 'printf fromdefault; cat'] }),
      wrapSpec: (cwd, spec) => {
        seen.push({ cwd, spec });
        return { file: '/bin/sh', args: ['-c', 'printf fromwrapper; cat'] };
      },
    });
    const keyA = '/tmp/wrapA\0shell';
    const keyB = '/tmp/wrapB\0codex';
    try {
      await wrapped.ensure(keyA, '/tmp', undefined);
      await wrapped.ensure(keyB, '/tmp', shSpec);
      await vwait(() => wrapped.snapshot(keyA).includes('fromwrapper'));
      await vwait(() => wrapped.snapshot(keyB).includes('fromwrapper'));
      expect(seen).toEqual([
        { cwd: '/tmp', spec: { file: '/bin/sh', args: ['-c', 'printf fromdefault; cat'] } },
        { cwd: '/tmp', spec: shSpec },
      ]);
    } finally {
      wrapped.kill(keyA);
      wrapped.kill(keyB);
      wrapped.destroy();
    }
  }, 20000);

  it('status() reports running (pid null) while an open is in flight, not exited', async () => {
    // A second attach racing the first ensure() must see the spawn as already
    // in progress (so the registry's isRunning() tiebreaker does not mint a
    // fresh token for a process that is about to come up with the old one).
    const key = '/tmp\0shell';
    const p = manager.ensure(key, '/tmp', shSpec);
    expect(manager.status(key)).toEqual({ status: 'running', pid: null, exitCode: null });
    await p;
    expect(manager.status(key).status).toBe('running');
    manager.kill(key);
  }, 15000);

  it('ensure() re-arms after the daemon dies and reconnect gave up', async () => {
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    // Kill the daemon out from under the manager.
    const manifest = JSON.parse(fs.readFileSync(path.join(stateDir, 'ptyd', 'manifest.json'), 'utf8'));
    process.kill(manifest.pid, 'SIGKILL');
    await vwait(() => manager.status(key).status === 'exited', 15000);
    // A fresh ensure spawns a new daemon (background loop may or may not
    // have won the race — both paths must end with a working session).
    const info = await manager.ensure(key, '/tmp', shSpec);
    expect(info.status).toBe('running');
    const m2 = JSON.parse(fs.readFileSync(path.join(stateDir, 'ptyd', 'manifest.json'), 'utf8'));
    expect(m2.pid).not.toBe(manifest.pid);
    manager.kill(key);
  }, 30000);

  it('a snapshot asked for again is not built again until the screen changes', async () => {
    manager.destroy();
    let built = 0;
    manager = await createDaemonTerminalManager({
      stateDir, daemonScript,
      makeEmulator: (cols, rows) => {
        const emu = new headlessPkg.Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
        const serialize = new serializePkg.SerializeAddon();
        emu.loadAddon(serialize);
        const real = serialize.serialize.bind(serialize);
        serialize.serialize = (o) => { built += 1; return real(o); };
        return { emu, serialize };
      },
    });
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    const at = built;
    const first = manager.snapshot(key);
    expect(manager.snapshot(key)).toBe(first);
    expect(built).toBe(at);
    manager.write(key, 'more\n');
    await vwait(() => manager.snapshot(key).includes('more'));
    expect(built).toBeGreaterThan(at);
    const before = built;
    manager.resize(key, 100, 30);
    manager.snapshot(key);
    expect(built).toBe(before + 1);
    manager.kill(key);
  });

  it('snapshotTail reads the end without the scrollback above it', async () => {
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', { file: '/bin/sh', args: ['-c', 'i=0; while [ $i -lt 500 ]; do echo "line-$i-"; i=$((i+1)); done; printf ready; cat'] });
    await vwait(() => manager.snapshot(key).includes('ready'));
    expect(manager.snapshot(key)).toContain('line-3-');
    const tail = manager.snapshotTail(key, 10);
    expect(tail).toContain('ready');
    expect(tail).toContain('line-470-');
    expect(tail).not.toContain('line-400-');
    expect(manager.snapshotTail('/nope\0shell', 10)).toBe('');
    manager.kill(key);
  });

  it('a tab that ended lets go of its screen, keeps a short tail, and can be opened again; a Run terminal keeps its log', async () => {
    manager.destroy();
    let alive = 0;
    manager = await createDaemonTerminalManager({
      stateDir, daemonScript,
      makeEmulator: (cols, rows) => {
        const emu = new headlessPkg.Terminal({ cols, rows, allowProposedApi: true, scrollback: 10_000 });
        const serialize = new serializePkg.SerializeAddon();
        emu.loadAddon(serialize);
        alive += 1;
        const dispose = emu.dispose.bind(emu);
        let gone = false;
        emu.dispose = () => { if (!gone) { gone = true; alive -= 1; } dispose(); };
        return { emu, serialize };
      },
    });
    const long = { file: '/bin/sh', args: ['-c', 'i=0; while [ $i -lt 4000 ]; do echo "line-$i-"; i=$((i+1)); done; echo bye'] };
    const key = '/tmp\0shell';
    const run = '/tmp\0run';
    await manager.ensure(key, '/tmp', long);
    await vwait(() => manager.status(key).status === 'exited');
    expect(alive).toBe(0);
    expect(manager.snapshot(key)).toContain('bye');
    expect(manager.snapshot(key).length).toBeLessThanOrEqual(16 * 1024);
    expect(alive).toBe(0); // looking does not bring it back
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    expect(manager.snapshot(key)).not.toContain('bye');
    manager.kill(key);
    await manager.ensure(run, '/tmp', long);
    await vwait(() => manager.status(run).status === 'exited');
    await vwait(() => manager.snapshot(run).includes('bye'));
    expect(manager.snapshot(run)).toContain('line-500-');
  }, 30000);

  it('adopting a daemon does not feed replays into the screen emulator until snapshot() asks', async () => {
    // A server restart resubscribes to EVERY session with replay. Running each
    // 256 KB ring through a headless terminal at boot pegged the event loop for
    // dozens of sessions (HTTP "Failed to fetch"), and the stalled socket read
    // made the daemon cut the connection. Bytes go to the mirror only; the
    // emulator is rebuilt from the mirror on the first snapshot.
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    manager.destroy();

    let emuWrites = 0;
    const manager2 = await createDaemonTerminalManager({
      stateDir,
      daemonScript,
      makeEmulator: (cols, rows) => {
        const emu = new headlessPkg.Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
        const serialize = new serializePkg.SerializeAddon();
        emu.loadAddon(serialize);
        const write = emu.write.bind(emu);
        emu.write = ((data: string | Uint8Array, cb?: () => void) => { emuWrites++; return write(data, cb); }) as typeof emu.write;
        return { emu, serialize };
      },
    });
    try {
      await vwait(() => manager2.liveSessions().length === 1);
      await new Promise((r) => setTimeout(r, 300)); // replay has landed by now
      expect(emuWrites).toBe(0);
      expect(manager2.snapshot(key)).toContain('ready'); // rebuilt lazily
      expect(emuWrites).toBeGreaterThan(0);
    } finally {
      manager2.kill(key);
      manager2.destroy();
    }
  }, 20000);

  it('a dropped daemon connection does not report live sessions as exited when the daemon is still up', async () => {
    // Cut the wire between manager and daemon with a unix-socket proxy. The
    // daemon and its sessions are untouched, so the reconnect resync must find
    // them running — no exit event, status never flips.
    const key = '/tmp\0shell';
    await manager.ensure(key, '/tmp', shSpec);
    await vwait(() => manager.snapshot(key).includes('ready'));
    manager.destroy();

    const sockDir = path.join(stateDir, 'ptyd');
    const real = path.join(sockDir, 'ptyd.real.sock');
    const front = path.join(sockDir, 'ptyd.sock');
    fs.renameSync(front, real); // the daemon keeps listening on the moved inode
    const wires = new Set<net.Socket>();
    const proxy = net.createServer((client) => {
      const upstream = net.connect(real);
      wires.add(client); wires.add(upstream);
      client.pipe(upstream); upstream.pipe(client);
      const drop = () => { client.destroy(); upstream.destroy(); wires.delete(client); wires.delete(upstream); };
      client.on('close', drop); upstream.on('close', drop);
      client.on('error', drop); upstream.on('error', drop);
    });
    await new Promise<void>((r) => proxy.listen(front, r));

    const manager2 = await createDaemonTerminalManager({ stateDir, daemonScript });
    try {
      await vwait(() => manager2.snapshot(key).includes('ready')); // the replay at boot has landed
      let exits = 0;
      manager2.onExit(key, () => { exits++; });
      const got: string[] = [];
      manager2.subscribe(key, (d) => got.push(d));
      for (const w of wires) w.destroy(); // the wire drops; the daemon does not
      // Reconnect + resync must settle with the session still running.
      await new Promise((r) => setTimeout(r, 1500));
      expect(manager2.status(key).status).toBe('running');
      expect(exits).toBe(0);
      expect(got.join('')).toBe(''); // an open tab is not sent its old output again
      manager2.write(key, 'still-here\n');
      await vwait(() => got.join('').includes('still-here'));
    } finally {
      manager2.kill(key);
      manager2.destroy();
      await new Promise<void>((r) => proxy.close(() => r()));
      try { fs.renameSync(real, front); } catch { /* afterEach kills by pid anyway */ }
    }
  }, 30000);
});
