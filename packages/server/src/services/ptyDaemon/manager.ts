// TerminalManager implemented over strado-ptyd. The server keeps a local
// mirror per session (status + decoded scrollback + EventEmitter) so every
// interface method except ensure() stays synchronous. The daemon's byte ring
// buffer is the source of truth; the mirror refills from replay on (re)connect.

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { SessionMeta, UpgradeResult } from '@strado/ptyd/protocol';
import {
  isRunKey,
  isSetupKey,
  parseSessionKey,
  spawnEnv,
  type BuildSpec,
  type ExtraEnv,
  type LiveSession,
  type SpawnSpec,
  type SpecWrapper,
  type TerminalInfo,
  type TerminalManager,
} from '../terminalManager.js';
import { createDaemonClient, type DaemonClient } from './client.js';
import { appendTail, detachedTail } from '../outputTail.js';
import { daemonBinaryReplaced, daemonExecPath, processStartedAt, pruneHelperCopies, type HelperRuntime, ensurePtyDaemon, probeDaemon, readExpectedDaemonVersion, readManifest, versionLess } from './supervisor.js';
import { defaultShell } from '../platform.js';
// CJS packages: named imports fail under Node ESM (the runtime lexer doesn't
// see `Terminal`/`SerializeAddon` as named exports), so import the default.
import headlessPkg from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';

const HeadlessTerminal = headlessPkg.Terminal;
const SerializeAddon = serializePkg.SerializeAddon;
type HeadlessTerm = InstanceType<typeof HeadlessTerminal>;
type Serialize = InstanceType<typeof SerializeAddon>;

/** Whole snapshots kept ready (about 1 MB each for a full tab). */
const SNAPS_KEPT = 6;
/** Raw output kept of a tab that ended, in chars. */
const ENDED_TAIL = 16 * 1024;
/** Lines the headless mirror keeps; matches the window's xterm. */
const TERMINAL_SCROLLBACK = 10_000;

const defaultBuildSpec: BuildSpec = () => ({
  file: defaultShell(),
  args: ['-l', '-c', 'claude'],
});

type Mirror = {
  info: TerminalInfo;
  buffer: string;
  decoder: StringDecoder; // one per session: chunk edges can split multibyte chars
  emitter: EventEmitter;
  // Server-side terminal emulator for the session's SCREEN. The daemon's byte
  // ring buffer (mirrored in `buffer`) is raw output, which cannot reconstruct
  // a live alt-screen TUI on reconnect: a long-running app (opencode/opentui)
  // draws its base frame once, then emits only deltas, so the base scrolls out
  // of the ring and a replay paints nothing. Feeding the same bytes into this
  // emulator keeps a live cell grid — always the current screen regardless of
  // how many bytes flowed — so snapshot() can serialize it (alt-screen and all)
  // the way tmux reattaches. See snapshot().
  // Null once the session ended (release): a fresh one comes with the next open.
  emu: HeadlessTerm | null;
  serialize: Serialize | null;
  // True while the emulator has NOT seen the bytes in `buffer`. Set when a
  // replay is expected (adoption/resync): feeding dozens of 256 KB rings
  // through headless terminals at boot pegs the event loop, stalls the
  // daemon socket read and starves HTTP. The emulator is rebuilt from the
  // mirror on the first snapshot() that needs it — same bytes, same screen.
  emuStale: boolean;
  emuSize: { cols: number; rows: number };
  /** After a reconnect, until the daemon's replay lands: what subscribers already got. */
  shown: string;
};

/** The part of a replay that comes after what was already shown. */
function unseen(shown: string, replay: string): string {
  if (replay.startsWith(shown)) return replay.slice(shown.length);
  const end = shown.slice(-4096); // the ring dropped its start since
  const at = replay.lastIndexOf(end);
  return at === -1 ? replay : replay.slice(at + end.length);
}

export type EmulatorFactory = (cols: number, rows: number) => { emu: HeadlessTerm; serialize: Serialize };

const defaultMakeEmu: EmulatorFactory = (cols, rows) => {
  const emu = new HeadlessTerminal({ cols, rows, allowProposedApi: true, scrollback: TERMINAL_SCROLLBACK });
  const serialize = new SerializeAddon();
  emu.loadAddon(serialize);
  return { emu, serialize };
};

export type DaemonTerminalManagerOptions = {
  stateDir: string;
  daemonScript: string;
  buildSpec?: BuildSpec;
  wrapSpec?: SpecWrapper;
  onData?: (key: string, text: string) => void;
  onExit?: (key: string) => void;
  extraEnv?: ExtraEnv;
  /** Test seam: observe or replace the per-session screen emulator. */
  makeEmulator?: EmulatorFactory;
  /** Test seam: whether the running daemon's program file was replaced (default: daemonBinaryReplaced). */
  daemonReplaced?: (pid: number) => boolean;
  /** Test seam: the file a daemon runs from (default: daemonExecPath). */
  daemonRunsFrom?: (pid: number) => string | null;
  /** Test seam: the stable helper copy (default: what ensurePtyDaemon found). */
  runtime?: HelperRuntime | null;
};

// Yield to the event loop this often while resubscribing at resync, so a
// large session set does not block HTTP for the whole loop.
const RESYNC_YIELD_EVERY = 8;

export async function createDaemonTerminalManager(
  opts: DaemonTerminalManagerOptions,
): Promise<TerminalManager & { destroy(): void }> {
  const buildSpec = opts.buildSpec ?? defaultBuildSpec;
  // One place where a spec is settled, so the wrapper cannot be bypassed by
  // the override path. Mirrored in terminalManager.ts.
  const resolveSpec = (key: string, cwd: string, override?: SpawnSpec, extraEnvKeys?: string[]): SpawnSpec => {
    const spec = override ?? buildSpec(cwd);
    return opts.wrapSpec && !isSetupKey(key) ? opts.wrapSpec(cwd, spec, extraEnvKeys) : spec;
  };
  const mirrors = new Map<string, Mirror>();
  // The last few whole snapshots: building one from a full scrollback takes
  // about 100 ms, and going back and forth between tabs asks for the same ones.
  // Anything that changes a screen drops its entry.
  const snaps = new Map<Mirror, string>();
  const keepSnap = (m: Mirror, out: string) => {
    snaps.delete(m);
    snaps.set(m, out);
    if (snaps.size > SNAPS_KEPT) snaps.delete(snaps.keys().next().value!);
  };
  const inflightOpens = new Map<string, Promise<TerminalInfo>>();
  const makeEmu = opts.makeEmulator ?? defaultMakeEmu;

  // Replace a mirror's emulator with a fresh one at the given size. Called
  // wherever the byte mirror is cleared for a daemon replay (open, resync):
  // the replay re-feeds the whole ring buffer, so the emulator must start
  // empty and the right size or the reconstructed screen would be doubled or
  // clipped.
  const resetEmu = (m: Mirror, cols: number, rows: number) => {
    snaps.delete(m);
    try { m.emu?.dispose(); } catch { /* ignore */ }
    const next = makeEmu(cols, rows);
    m.emu = next.emu;
    m.serialize = next.serialize;
    m.emuSize = { cols, rows };
  };
  // Bring a stale emulator up to date with the mirror in one write.
  const refreshEmu = (m: Mirror) => {
    if (!m.emuStale) return;
    m.emuStale = false;
    resetEmu(m, m.emuSize.cols, m.emuSize.rows);
    if (m.buffer) m.emu!.write(m.buffer, () => { snaps.delete(m); });
  };
  // A tab that ended keeps no screen: a full one is about 23 MB, and the only
  // readers of an ended session are Run and setup terminals, which show their log.
  const release = (key: string, m: Mirror) => {
    if (m.info.status !== 'exited' || isRunKey(key) || isSetupKey(key)) return;
    snaps.delete(m);
    try { m.emu?.dispose(); } catch { /* ignore */ }
    m.emu = null;
    m.serialize = null;
    m.emuStale = true;
    m.buffer = detachedTail(m.buffer, ENDED_TAIL);
  };
  /** The emulator's screen and `scrollback` lines above it (all of them when absent). */
  const read = (m: Mirror, scrollback?: number): string => {
    // First look after adoption: kick the emulator rebuild and hand back the
    // raw mirror this once. Headless xterm parses asynchronously, so the
    // grid is not ready in this tick — and after a replay the raw ring holds
    // exactly the bytes the emulator would have anyway.
    if (m.emuStale || !m.serialize) {
      if (m.info.status === 'running') refreshEmu(m);
      return m.buffer;
    }
    return m.serialize.serialize(scrollback === undefined ? undefined : { scrollback });
  };

  const ensured = await ensurePtyDaemon({ stateDir: opts.stateDir, daemonScript: opts.daemonScript });
  const { socketPath, daemonVersion } = ensured;
  const runtime = opts.runtime !== undefined ? opts.runtime : ensured.runtime ?? null;
  const client: DaemonClient = createDaemonClient(socketPath);
  await client.connect();

  const mirror = (key: string): Mirror => {
    let m = mirrors.get(key);
    if (!m) {
      const { emu, serialize } = makeEmu(80, 24); // real size set on open/resync
      m = {
        info: { status: 'exited', pid: null, exitCode: null },
        buffer: '',
        decoder: new StringDecoder('utf8'),
        emitter: new EventEmitter(),
        emu,
        serialize,
        emuStale: false,
        emuSize: { cols: 80, rows: 24 },
        shown: '',
      };
      m.emitter.setMaxListeners(0);
      mirrors.set(key, m);
    }
    return m;
  };

  // Subscriber callbacks are host code (app.ts wiring). A throw from one must
  // never abort a resync/reconnect loop mid-iteration or surface as an
  // unhandled rejection — log and carry on.
  const notifyData = (key: string, text: string) => {
    try {
      opts.onData?.(key, text);
    } catch (err) {
      process.stderr.write(`[ptyd-manager] subscriber callback threw: ${(err as Error)?.message ?? err}\n`);
    }
  };
  const notifyExit = (key: string) => {
    try {
      opts.onExit?.(key);
    } catch (err) {
      process.stderr.write(`[ptyd-manager] subscriber callback threw: ${(err as Error)?.message ?? err}\n`);
    }
  };

  client.onOutput((key, chunk) => {
    const m = mirror(key);
    const text = m.decoder.write(chunk);
    if (!text) return;
    m.buffer = appendTail(m.buffer, text);
    // A stale emulator catches up from `buffer` on demand; feeding it now
    // would just double the work.
    // It parses later, so a snapshot taken before then is out of date too.
    snaps.delete(m);
    if (!m.emuStale) m.emu?.write(text, () => { snaps.delete(m); }); // keep the screen emulator current for snapshot()
    const fresh = m.shown ? unseen(m.shown, text) : text;
    m.shown = '';
    if (!fresh) return;
    m.emitter.emit('data', fresh);
    notifyData(key, fresh);
  });

  // Sessions whose open the daemon has not answered yet, and how they ended if
  // that came in the same read as the answer.
  const opening = new Map<string, { code: number | null } | null>();

  const sessionEnded = (key: string, code: number | null) => {
    const m = mirror(key);
    m.info = { status: 'exited', pid: null, exitCode: code };
    m.emitter.emit('exit', code ?? 0);
    notifyExit(key);
    release(key, m);
  };
  client.onSessionExit((key, code) => {
    if (!mirrors.has(key)) return; // foreign session (other client's) — not ours
    if (opening.has(key)) opening.set(key, { code });
    else sessionEnded(key, code);
  });

  // Recovery both at boot (adopt a daemon that outlived the last server) and
  // when the daemon connection drops (daemon crashed or was restarted).
  //
  // At boot only, an "Add over SSH" pty is ended, not adopted: its job died
  // with the last server, and an orphaned ssh or sudo prompt would sit in the
  // daemon with nobody able to reach or end it. A reconnect keeps them — the
  // job that owns them is still running in this process.
  const resync = async (boot = false) => {
    let sessions = await client.list();
    if (boot) {
      for (const s of sessions) if (isSetupKey(s.id)) client.close(s.id);
      sessions = sessions.filter((s) => !isSetupKey(s.id));
    }
    const liveIds = new Set(sessions.map((s) => s.id));
    let n = 0;
    for (const s of sessions) {
      const m = mirror(s.id);
      m.info = { status: 'running', pid: s.pid, exitCode: null };
      m.shown = m.buffer;
      m.buffer = '';
      m.decoder = new StringDecoder('utf8');
      // Replay lands in `buffer` only; the emulator is rebuilt at the daemon's
      // size by the first snapshot() — see Mirror.emuStale.
      m.emuStale = true;
      m.emuSize = { cols: s.cols, rows: s.rows };
      client.subscribe(s.id, true); // replay refills the mirror buffer
      if (++n % RESYNC_YIELD_EVERY === 0) await new Promise<void>((r) => setImmediate(r));
    }
    // Anything we believed was running but the daemon no longer has, exited
    // while we were away.
    for (const [key, m] of mirrors) {
      if (m.info.status === 'running' && !liveIds.has(key)) {
        m.info = { status: 'exited', pid: null, exitCode: null };
        m.emitter.emit('exit', 0);
        notifyExit(key);
        release(key, m);
      }
    }
  };
  await resync(true);

  let destroyed = false;
  let reconnecting = false;
  let connected = true; // set false on disconnect, true after successful (re)connect+resync
  // True while a deliberate daemon upgrade is in flight: the disconnect is
  // EXPECTED and the sessions are alive in the successor — do not mark
  // mirrors exited, do not emit exit events, do not run the crash loop.
  let upgrading = false;
  // Handle of the in-flight background reconnect loop, so ensure() can join
  // it instead of racing a duplicate spawn/connect while one is underway.
  let reconnectPromise: Promise<void> | null = null;
  // Handle of the in-flight upgrade (boot-time today, runtime-triggered if we
  // ever add it), so ensure() can join it rather than re-arming underneath a
  // handoff that is about to reconnect anyway.
  let upgradePromise: Promise<void> | null = null;
  // Everything we believed was running is gone: the daemon died and could
  // not be brought back. Tell subscribers once.
  const markAllExited = () => {
    for (const [key, m] of mirrors) {
      if (m.info.status === 'running') {
        m.info = { status: 'exited', pid: null, exitCode: null };
        m.emitter.emit('exit', 0);
        notifyExit(key);
        release(key, m);
      }
    }
  };
  client.onDisconnect(() => {
    connected = false;
    if (destroyed || reconnecting || upgrading) return;
    reconnecting = true;
    // The wire dropped. That is NOT proof the sessions died: a slow read on
    // our side, or a daemon restart via handoff, drops the socket while every
    // pty lives on. Reconnect and let resync tell the truth — it marks exited
    // exactly the sessions the daemon no longer lists. Only if the daemon
    // cannot be reached at all do we declare everything gone.
    reconnectPromise = (async () => {
      try {
        for (let attempt = 0; attempt < 5 && !destroyed; attempt++) {
          try {
            await ensurePtyDaemon({ stateDir: opts.stateDir, daemonScript: opts.daemonScript });
            if (destroyed) return;
            await client.connect();
            if (destroyed) return;
            await resync();
            connected = true;
            return;
          } catch {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
            if (destroyed) return;
          }
        }
        if (!destroyed) {
          process.stderr.write('[ptyd-manager] reconnect gave up after 5 attempts; terminals unavailable until server restart\n');
          markAllExited();
        }
      } finally {
        reconnecting = false;
        reconnectPromise = null;
      }
    })();
  });

  async function upgradeDaemon(running: string, why: string): Promise<void> {
    process.stderr.write(`[ptyd-manager] ${why}; upgrading via fd handoff\n`);
    upgrading = true;
    try {
      let result: UpgradeResult;
      try {
        result = await client.prepareUpgrade(runtime);
      } catch (err) {
        // Reply lost in the disconnect race — the handoff may still have
        // succeeded. Fall through to reconnect; resync tells the truth.
        process.stderr.write(`[ptyd-manager] prepare-upgrade reply lost (${(err as Error).message}); reconnecting\n`);
        result = { ok: true as const, successorPid: -1 };
      }
      if (!result.ok) {
        process.stderr.write(`[ptyd-manager] daemon refused upgrade: ${result.reason}; staying on v${running}\n`);
        return; // conn is still alive; nothing changed
      }
      // Predecessor is exiting. Reconnect to the successor with patience —
      // it binds only after the predecessor fully closes.
      const deadline = Date.now() + 10_000;
      for (;;) {
        await new Promise((r) => setTimeout(r, 200));
        if (destroyed) return;
        try {
          // Adopt-only: probe the socket for the successor. ensurePtyDaemon
          // would SPAWN on probe failure, and a fresh zero-session daemon
          // racing the successor's bind can starve it into exiting with
          // every session. Only probe until the deadline.
          await probeDaemon(socketPath, 1_000);
          // Now guaranteed to adopt: rewrites the manifest to the successor's pid.
          await ensurePtyDaemon({ stateDir: opts.stateDir, daemonScript: opts.daemonScript });
          if (destroyed) return;
          await client.connect();
          if (destroyed) return;
          await resync(); // sessions come back running — no exit events fired
          connected = true;
          process.stderr.write('[ptyd-manager] upgrade complete; sessions preserved\n');
          return;
        } catch (err) {
          if (Date.now() > deadline) {
            // Successor never answered. Last resort: spawn-capable ensure so
            // terminals at least work again (sessions are gone either way).
            process.stderr.write(
              `[ptyd-manager] successor never answered: ${(err as Error).message}; falling back\n`,
            );
            try {
              await ensurePtyDaemon({ stateDir: opts.stateDir, daemonScript: opts.daemonScript });
              await client.connect();
              await resync();
              connected = true;
            } catch {
              markAllExited(); // the next ensure() re-arms
            }
            return;
          }
        }
      }
    } finally {
      upgrading = false;
    }
  }

  const HANDOFF_FLOOR = '0.2.0'; // first daemon version that understands prepare-upgrade
  const expectedDaemonVersion = readExpectedDaemonVersion(opts.daemonScript);
  const RUNTIME_FLOOR = '0.2.4'; // first daemon that starts its successor where it is told
  const samePath = (a: string, b: string) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return a === b; } };
  // The daemon in the manifest runs from somewhere other than the stable helper
  // copy (ptyd 0.2.3 started its successors from the app's own bundle).
  const misplaced = (): { pid: number; version: string; at: string } | null => {
    if (!runtime) return null;
    const m = readManifest(opts.stateDir);
    if (!m || versionLess(m.daemonVersion, RUNTIME_FLOOR)) return null;
    const at = (opts.daemonRunsFrom ?? daemonExecPath)(m.pid);
    return at && !samePath(at, runtime.node) ? { pid: m.pid, version: m.daemonVersion, at } : null;
  };
  /** `why`: hand off first (drift, a replaced file); then, either way, onto the stable copy if needed. */
  const startUpgrade = async (why: string | null) => {
    upgradePromise = (async () => {
      if (why) await upgradeDaemon(daemonVersion, why);
      const off = misplaced();
      if (off) await upgradeDaemon(off.version, `daemon ${off.pid} runs from ${off.at}; moving it onto the stable helper copy`);
    })()
      // Like reconnectPromise, this handle must never reject: ensure() awaits
      // it to join a handoff, and a rejection there would fail a terminal open
      // for a failure the upgrade path already handled.
      .catch((err) => {
        process.stderr.write(`[ptyd-manager] upgrade failed: ${(err as Error)?.message ?? err}\n`);
      })
      .finally(() => {
        upgradePromise = null;
      });
    // A wedged handoff must not wedge server boot: give it 20s, then continue
    // constructing. The daemon (predecessor or successor) keeps running either
    // way, and the upgrade keeps going in the background — ensure() joins
    // `upgradePromise` before re-arming so it can't race the handoff.
    await Promise.race([upgradePromise, new Promise<void>((r) => setTimeout(r, 20_000).unref())]);
  };
  // Same version, but an app update replaced the file the daemon runs from:
  // macOS then refuses the microphone and Desktop to every terminal under it.
  // A daemon started from the new file (the handoff's successor) is trusted again.
  const daemonPid = readManifest(opts.stateDir)?.pid ?? -1;
  const replaced = !versionLess(daemonVersion, HANDOFF_FLOOR) && (opts.daemonReplaced ?? daemonBinaryReplaced)(daemonPid);
  if (expectedDaemonVersion && versionLess(daemonVersion, expectedDaemonVersion)) {
    if (versionLess(daemonVersion, HANDOFF_FLOOR)) {
      // A pre-handoff daemon answers prepare-upgrade with an EPROTO error frame
      // it never even routes back to us — asking would just burn the 15s client
      // timeout on every boot and report a bogus "upgrade complete".
      const manifest = path.join(opts.stateDir, 'ptyd', 'manifest.json');
      process.stderr.write(
        `[ptyd-manager] running daemon v${daemonVersion} predates fd handoff; ` +
          `it cannot be upgraded in place — stop it manually when its sessions drain ` +
          `(its pid is the "pid" field in ${manifest}) and the next boot ` +
          `spawns v${expectedDaemonVersion}\n`,
      );
    } else {
      await startUpgrade(`daemon v${daemonVersion} < bundled v${expectedDaemonVersion}`);
    }
  } else if (replaced) {
    await startUpgrade(`daemon ${daemonPid}'s program file was replaced (an app update)`);
  } else if (misplaced()) {
    await startUpgrade(null);
  }

  // Retired helper copies go once no open terminal started under them
  // (supervisor.pruneHelperCopies). After boot settles; once is enough —
  // what is still in use now is cleaned up by a later boot.
  const pruneTimer = setTimeout(() => {
    if (destroyed || !runtime) return;
    const starts = [...mirrors.values()]
      .filter((m) => m.info.status === 'running' && m.info.pid)
      .map((m) => processStartedAt(m.info.pid!))
      .filter((t): t is number => t !== null);
    try { pruneHelperCopies(opts.stateDir, starts.length ? Math.min(...starts) : null); } catch { /* best-effort */ }
  }, 30_000);
  pruneTimer.unref();

  return {
    async ensure(key, cwd, spec, size, ensureOpts) {
      const m = mirror(key);
      if (m.info.status === 'running') return { ...m.info };
      // Two racing ensures (WS reconnect storm, second tab) must share one
      // open: the daemon rejects the duplicate and the client's per-id
      // pending entry would orphan the first caller into a 10s timeout.
      const inflight = inflightOpens.get(key);
      if (inflight) return inflight;
      const inflightOpen = (async () => {
        if (!connected) {
          // An upgrade handoff is a deliberate disconnect that reconnects
          // itself — join it before considering a re-arm, or we'd spawn/connect
          // underneath the successor's own reconnect.
          if (upgrading && upgradePromise) await upgradePromise;
          // A background reconnect may already be in flight (daemon just
          // died) — join it instead of racing a duplicate spawn/connect.
          // This never rejects: the loop swallows its own errors and only
          // sets `connected` on success.
          if (reconnecting && reconnectPromise) await reconnectPromise;
          if (!connected) {
            // Either the background loop gave up (daemon was down >15s), or
            // none was running at all. A new ensure is the user trying
            // again — re-arm the connection inline.
            await ensurePtyDaemon({ stateDir: opts.stateDir, daemonScript: opts.daemonScript });
            await client.connect();
            await resync();
            connected = true;
          }
        }
        const s: SpawnSpec = resolveSpec(key, cwd, spec, ensureOpts?.env ? Object.keys(ensureOpts.env) : undefined);
        const meta: SessionMeta = {
          shell: s.file,
          argv: s.args,
          cwd,
          env: spawnEnv(key, cwd, opts.extraEnv, ensureOpts?.env),
          cols: size?.cols ?? 80,
          rows: size?.rows ?? 24,
        };
        opening.set(key, null);
        let ended: { code: number | null } | null | undefined;
        let pid: number;
        try {
          ({ pid } = await client.open(key, meta));
        } finally {
          ended = opening.get(key);
          opening.delete(key);
        }
        // Reported once our caller has had the chance to listen for it.
        if (ended) setImmediate(() => sessionEnded(key, ended.code));
        m.info = { status: 'running', pid, exitCode: null };
        m.shown = '';
        m.buffer = '';
        m.decoder = new StringDecoder('utf8');
        m.emuStale = false;
        resetEmu(m, meta.cols, meta.rows); // fresh screen at the spawn size
        // replay:true — the pty may emit its first bytes before our subscribe
        // frame lands; the ring buffer has them and the mirror was just
        // cleared, so replay is lossless and duplicate-free.
        client.subscribe(key, true);
        return { ...m.info };
      })();
      inflightOpens.set(key, inflightOpen);
      try {
        return await inflightOpen;
      } finally {
        inflightOpens.delete(key);
      }
    },
    write(key, data) {
      if (mirror(key).info.status === 'running') client.input(key, Buffer.from(data, 'utf8'));
    },
    resize(key, cols, rows) {
      const m = mirror(key);
      // A client re-sending the size the session has (each layout frame does,
      // and every attachment on reconnect): no round trip to ptyd, no reflow.
      if (m.emuSize.cols === cols && m.emuSize.rows === rows) return;
      if (m.info.status === 'running') {
        client.resize(key, cols, rows);
        m.emuSize = { cols, rows };
        snaps.delete(m);
        if (!m.emuStale) {
          try { m.emu?.resize(cols, rows); } catch { /* ignore invalid dims */ }
        }
      }
    },
    snapshot(key) {
      const m = mirrors.get(key);
      if (!m) return '';
      if (m.emuStale) return read(m);
      const had = snaps.get(m);
      if (had !== undefined) return had;
      // Serialize the emulator's current screen: a self-contained escape
      // sequence that reconstructs exactly what's on screen (alt-screen,
      // colors, cursor) when replayed into the client's fresh xterm. Falls
      // back to the raw byte mirror if serialization ever throws.
      try {
        let out = read(m);
        // @xterm/addon-serialize restores the mouse TRACKING mode (1000/1002/
        // 1003) but NOT the mouse ENCODING mode. A reattached mouse TUI
        // (opencode/opentui, lazygit, htop) still expects the SGR-encoded mouse
        // reports it enabled at startup; without re-asserting the encoding, the
        // fresh client terminal reverts to legacy X10 encoding and the app can't
        // parse clicks or wheel — select/scroll dies after a tab switch. Re-add
        // the encoding from the live emulator's mouse service (SGR / SGR_PIXELS;
        // DEFAULT needs nothing).
        const enc = (m.emu as unknown as {
          _core?: { coreMouseService?: { activeEncoding?: string } };
        })._core?.coreMouseService?.activeEncoding;
        if (enc === 'SGR') out += '\x1b[?1006h';
        else if (enc === 'SGR_PIXELS') out += '\x1b[?1016h';
        keepSnap(m, out);
        return out;
      } catch {
        return m.buffer;
      }
    },
    snapshotTail(key, lines) {
      const m = mirrors.get(key);
      if (!m) return '';
      try { return read(m, lines); } catch { return m.buffer; }
    },
    subscribe(key, cb) {
      const m = mirror(key);
      m.emitter.on('data', cb);
      return () => m.emitter.off('data', cb);
    },
    onExit(key, cb) {
      const m = mirror(key);
      m.emitter.on('exit', cb);
      return () => m.emitter.off('exit', cb);
    },
    status(key) {
      // A spawn is in flight for this key (open() hasn't resolved yet) — the
      // mirror's info is still last-known 'exited'. Report 'running' (pid
      // unknown) instead, or a racing register/attach for the same key would
      // see this as not-running and mint a fresh token for a process that is
      // about to come up authenticated with the old one, which can then never
      // authenticate until it is respawned.
      if (inflightOpens.has(key)) return { status: 'running', pid: null, exitCode: null };
      return mirrors.get(key)?.info ?? { status: 'exited', pid: null, exitCode: null };
    },
    kill(key) {
      if (mirror(key).info.status === 'running') client.close(key); // daemon escalates
    },
    killUnder(pathPrefix) {
      const under = pathPrefix.endsWith('/') ? pathPrefix : pathPrefix + '/';
      for (const [key, m] of mirrors) {
        const worktreePath = key.split('\0')[0]!;
        if ((worktreePath === pathPrefix || worktreePath.startsWith(under)) && m.info.status === 'running') {
          client.close(key);
        }
      }
    },
    liveSessions() {
      const out: LiveSession[] = [];
      for (const [key, m] of mirrors) {
        if (m.info.status !== 'running' || isRunKey(key) || isSetupKey(key)) continue;
        out.push(parseSessionKey(key));
      }
      return out;
    },
    destroy() {
      destroyed = true;
      clearTimeout(pruneTimer);
      for (const m of mirrors.values()) {
        try { m.emu?.dispose(); } catch { /* ignore */ }
      }
      client.destroy();
    },
  };
}
