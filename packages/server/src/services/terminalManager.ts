import { appendTail } from './outputTail.js';
import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { defaultShell } from './platform.js';
import { hooksDir } from './claudeHooks.js';
import { ANTIGRAVITY_ENV } from './antigravityLaunch.js';
import { opencodeConfigContent } from './opencodeLaunch.js';
import { SSH_SETUP_KEY_PREFIX } from './sshSetup/types.js';

export type TerminalStatus = 'running' | 'exited';
export type TerminalInfo = { status: TerminalStatus; pid: number | null; exitCode: number | null };

export type SpawnSpec = { file: string; args: string[] };
export type BuildSpec = (cwd: string) => SpawnSpec;
// Applied to whichever spec won — the built-in one or a caller's override —
// as the LAST step before spawning. The sandbox uses it to re-point a session
// at the worktree's container (services/sandbox/spec.ts); undefined means the
// spec spawns exactly as it always has.
// `extraEnvKeys` names env vars the caller sets on the spawn that must reach
// the wrapped process too (a dev server's PORT and worktree env); sessions
// pass nothing and keep the fixed forwarded set.
export type SpecWrapper = (cwd: string, spec: SpawnSpec, extraEnvKeys?: string[]) => SpawnSpec;
// Identity the agent registry mints for a given session key — layered over
// sessionEnv() at spawn time so sessionEnv itself stays a pure function of
// (key, cwd) with no knowledge of the registry.
export type ExtraEnv = (key: string, cwd: string) => Record<string, string>;

/** Every agent that has tabs of its own. */
export const AGENT_MODES = ['claude', 'codex', 'opencode', 'pi', 'antigravity'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];
export const TAB_MODES = [...AGENT_MODES, 'shell'] as const;
export type LiveSession = { path: string; mode: AgentMode | 'shell'; id: string };

/** A request's `mode`: claude when left out, null for one this version doesn't
 * know. (Older runners took an unknown mode for Claude, and opened that.) */
export function tabModeOf(raw: string | undefined): LiveSession['mode'] | null {
  if (!raw) return 'claude';
  return TAB_MODES.find((m) => m === raw) ?? null;
}

// Shell 1 keeps the historical un-suffixed key so sessions that were live
// before this change survive without migration.
export function shellKey(path: string, id: string): string {
  return id === '1' ? `${path}\0shell` : `${path}\0shell:${id}`;
}

// Claude 1 keeps the historical bare-path key for the same reason.
export function claudeKey(path: string, id: string): string {
  return id === '1' ? path : `${path}\0claude:${id}`;
}

// Codex 1 keeps the historical suffix-only key for the same reason.
export function codexKey(path: string, id: string): string {
  return id === '1' ? `${path}\0codex` : `${path}\0codex:${id}`;
}

// OpenCode 1 keeps the historical suffix-only key for the same reason.
export function opencodeKey(path: string, id: string): string {
  return id === '1' ? `${path}\0opencode` : `${path}\0opencode:${id}`;
}

// Pi 1 keeps the historical suffix-only key for the same reason.
export function piKey(path: string, id: string): string {
  return id === '1' ? `${path}\0pi` : `${path}\0pi:${id}`;
}

export function antigravityKey(path: string, id: string): string {
  return id === '1' ? `${path}\0antigravity` : `${path}\0antigravity:${id}`;
}

/** A worktree's Run terminal: one per run command (Run in the header starts
 * the default; `id` names another). Not a tab of the strip and never an
 * agent, so it is left out of liveSessions(); the process manager owns it. */
export function runKey(path: string, id?: string | null): string {
  return id ? `${path}\0run:${id}` : `${path}\0run`;
}

export const isRunKey = (key: string): boolean => /\0run(:[^\0]*)?$/.test(key);

/** An "Add over SSH" pty: the setup job's, never a tab or an agent. Left out
 * of liveSessions(), never sandbox-wrapped, and spawned without the session
 * env — no STRADO_* and no agent token ride along on an ssh to another box. */
export const isSetupKey = (key: string): boolean => key.startsWith(SSH_SETUP_KEY_PREFIX);

/** The session key for a (mode, path, id) triple. An agent launched inside a
 * Shell tab reports `shell:N` as its session id and lives under that Shell
 * tab's key — never under a per-mode key — so the prefix wins over the mode. */
export function sessionKeyFor(mode: LiveSession['mode'], path: string, id: string): string {
  if (id.startsWith('shell:')) return shellKey(path, id.slice('shell:'.length));
  switch (mode) {
    case 'shell': return shellKey(path, id);
    case 'claude': return claudeKey(path, id);
    case 'codex': return codexKey(path, id);
    case 'opencode': return opencodeKey(path, id);
    case 'pi': return piKey(path, id);
    case 'antigravity': return antigravityKey(path, id);
  }
}

export function parseSessionKey(key: string): LiveSession {
  const [path, suffix] = key.split('\0');
  if (!suffix) return { path: path!, mode: 'claude', id: '1' };
  if (suffix === 'codex') return { path: path!, mode: 'codex', id: '1' };
  if (suffix === 'opencode') return { path: path!, mode: 'opencode', id: '1' };
  if (suffix === 'pi') return { path: path!, mode: 'pi', id: '1' };
  if (suffix === 'antigravity') return { path: path!, mode: 'antigravity', id: '1' };
  if (suffix.startsWith('claude:')) return { path: path!, mode: 'claude', id: suffix.slice('claude:'.length) };
  if (suffix.startsWith('codex:')) return { path: path!, mode: 'codex', id: suffix.slice('codex:'.length) };
  if (suffix.startsWith('opencode:')) return { path: path!, mode: 'opencode', id: suffix.slice('opencode:'.length) };
  if (suffix.startsWith('pi:')) return { path: path!, mode: 'pi', id: suffix.slice('pi:'.length) };
  if (suffix.startsWith('antigravity:')) return { path: path!, mode: 'antigravity', id: suffix.slice('antigravity:'.length) };
  const id = suffix === 'shell' ? '1' : suffix.slice('shell:'.length);
  return { path: path!, mode: 'shell', id };
}

// The session-presence payload carried on worktree.updated events and the
// worktrees listing — derived from one worktree's live sessions. Single
// builder so the WS route, exit handler, kill route, and listing agree.
// `parkedClaude` are Claude tab ids with no process (claudePark.ts): they are
// listed with the live ones so the tab stays put, and flagged separately.
export function sessionsPayload(live: LiveSession[], parkedClaude: string[] = []) {
  const ids = (mode: LiveSession['mode']) =>
    live.filter((s) => s.mode === mode).map((s) => s.id).sort((a, b) => Number(a) - Number(b));
  const shellSessions = ids('shell');
  const liveClaude = ids('claude');
  const parkedClaudeSessions = parkedClaude.filter((id) => !liveClaude.includes(id));
  const claudeSessions = [...liveClaude, ...parkedClaudeSessions].sort((a, b) => Number(a) - Number(b));
  const codexSessions = ids('codex');
  const opencodeSessions = ids('opencode');
  const piSessions = ids('pi');
  const antigravitySessions = ids('antigravity');
  return {
    hasClaudeSession: claudeSessions.length > 0,
    hasCodexSession: codexSessions.length > 0,
    hasOpencodeSession: opencodeSessions.length > 0,
    hasPiSession: piSessions.length > 0,
    // Always there: a window reads its absence on a runner as "too old for it".
    hasAntigravitySession: antigravitySessions.length > 0,
    hasShellSession: shellSessions.length > 0,
    shellSessions,
    claudeSessions,
    parkedClaudeSessions,
    codexSessions,
    opencodeSessions,
    piSessions,
    antigravitySessions,
  };
}

// Vars that identify *this Strado instance* and must not leak into child
// shells. Two sources populate these: (1) applyProfileEnv writes profile
// identity (STRADO_HOME, STRADO_CONFIG_DIR, STRADO_PROFILE, PORT); (2)
// main.cjs sets packaging-specific paths/flags (STRADO_EMBEDS, STRADO_WEB_DIST,
// STRADO_HOOKS_DIR, STRADO_CDP_PORT). Without stripping, a nested instance
// (e.g., `npm run dev` in a terminal) inherits the outer instance's identity —
// wrong port, wrong hooks dir, wrong web dist, dead preview tabs.
//
// Deliberately NOT stripped: STRADO_INPROC_PTY is a test/break-glass toggle
// that nested instances should inherit. STRADO_LICENSE_REQUIRED gates the
// entire API and is handled separately.
const INSTANCE_IDENTITY_KEYS = [
  'STRADO_HOME',
  'STRADO_CONFIG_DIR',
  'STRADO_PROFILE',
  'PORT',
  'STRADO_EMBEDS',
  'STRADO_WEB_DIST',
  'STRADO_HOOKS_DIR',
  'STRADO_CDP_PORT',
  // This tab's own agent identity (minted by agentRegistry, delivered via
  // extraEnv). Without stripping it here, Strado-inside-Strado hands the
  // outer tab's token to any inner session whose extraEnv is empty.
  'STRADO_AGENT_ID',
  'STRADO_SCOPE_ID',
  'STRADO_AGENT_TOKEN',
] as const;

// Env every session spawns with, shared by the in-process manager and the
// ptyd-backed one. STRADO_SESSION_ID is derived from the session key so
// child processes (Claude Code hooks) can attribute their status posts to
// the right tab — two Claude sessions in one worktree must not overwrite
// each other.
export function sessionEnv(key: string, cwd: string): Record<string, string> {
  const env = { ...process.env };
  for (const k of INSTANCE_IDENTITY_KEYS) delete env[k];
  // A Run terminal is no tab. Its id is one the status routes refuse, so an
  // agent typed there once the run ended is not taken for a tab's agent
  // (without an id it would be tab 1).
  const session = isRunKey(key) ? { id: 'run', mode: 'run' } : parseSessionKey(key);
  return {
    ...env,
    // STRADO_WORKTREE lets tools inside the session (the per-worktree
    // preview MCP) resolve which worktree they belong to without guessing
    // from cwd.
    STRADO_WORKTREE: cwd,
    // Lets the opencode status plugin (and any future in-session tool)
    // reach this server without guessing the port.
    STRADO_STATUS_PORT: String(process.env.PORT ?? 7777),
    // The preview tools in the `strado` MCP server (hooks/mcp/preview.mjs) ask
    // this server which CDP target belongs to the worktree. Without this it
    // falls back to :7777 — so an agent under the dev instance would drive
    // the release instance's browser.
    STRADO_SERVER: `http://127.0.0.1:${process.env.PORT ?? 7777}`,
    STRADO_SESSION_ID: session.id,
    // Agent hooks namespace statuses from a generic Shell tab separately from
    // dedicated agent tabs (both may otherwise be numeric session "1").
    STRADO_SESSION_MODE: session.mode,
    // Shell sessions prepend this directory to PATH. The launchers instrument
    // agents typed manually without changing the user's global configuration.
    STRADO_AGENT_BIN_DIR: path.join(hooksDir(), 'bin'),
    // Claude's project hooks run this script by env, never by a path baked
    // into .claude/settings.local.json. A path written there goes stale when
    // the worktree or install that wrote it disappears (MODULE_NOT_FOUND on
    // every turn); the env always names THIS server's copy.
    STRADO_CLAUDE_HOOK: path.join(hooksDir(), 'claude-status-hook.mjs'),
    // A profile-aware bootstrap re-applies the launcher PATH after interactive
    // rc files. Without it, nvm/Homebrew entries added by .zshrc or .bashrc can
    // hide the Codex launcher while Claude's project hook still appears fine.
    STRADO_SHELL_BOOTSTRAP: path.join(hooksDir(), 'strado-shell-bootstrap'),
    // The bootstrap starts as a login shell, then execs the user's interactive
    // shell after applying the scoped PATH. Sandboxes override this to bash.
    STRADO_INNER_SHELL: defaultShell(),
    // Registers the `strado` MCP for OpenCode (tab or typed in a Shell) per
    // session, like Codex's -c flags: the user's global config is never
    // written, and a stale global `strado` entry is overridden.
    OPENCODE_CONFIG_CONTENT: opencodeConfigContent(env.OPENCODE_CONFIG_CONTENT),
    ...ANTIGRAVITY_ENV,
  } as Record<string, string>;
}

// What an "Add over SSH" pty may see of this server's env: enough for the
// user's own ssh (config, agent, known_hosts, a sane terminal) and nothing
// else — no API keys, no STRADO_*, nothing a remote could be handed.
const SETUP_ENV_KEYS = new Set(['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'LANG', 'TMPDIR', 'SSH_AUTH_SOCK']);

/** The env a session spawns with; shared by the in-process manager and the
 * ptyd-backed one. A setup key gets an allowlist of the user's own env. */
export function spawnEnv(key: string, cwd: string, extraEnv?: ExtraEnv, env?: Record<string, string>): Record<string, string> {
  if (isSetupKey(key)) {
    const own: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && (SETUP_ENV_KEYS.has(k) || k.startsWith('LC_'))) own[k] = v;
    }
    return { ...own, ...(env ?? {}) };
  }
  return { ...sessionEnv(key, cwd), ...(extraEnv?.(key, cwd) ?? {}), ...(env ?? {}) };
}


const defaultBuildSpec: BuildSpec = () => ({
  file: defaultShell(),
  args: ['-l', '-c', 'claude'],
});

/** `env` is set on the spawn itself, over the session env (never typed into
 * the terminal, so secrets stay out of scrollback and shell history). */
export type EnsureOptions = { env?: Record<string, string> };

export type TerminalManager = {
  ensure(key: string, cwd: string, spec?: SpawnSpec, size?: { cols: number; rows: number }, opts?: EnsureOptions): Promise<TerminalInfo>;
  write(key: string, data: string): void;
  resize(key: string, cols: number, rows: number): void;
  snapshot(key: string): string;
  /** The screen and about `lines` lines above it: cheap, for looking at the end. snapshot() rebuilds all of the scrollback. */
  snapshotTail(key: string, lines: number): string;
  subscribe(key: string, cb: (data: string) => void): () => void;
  onExit(key: string, cb: (exitCode: number) => void): () => void;
  status(key: string): TerminalInfo;
  kill(key: string): void;
  killUnder(pathPrefix: string): void;
  liveSessions(): LiveSession[];
};

type Session = {
  pty: IPty;
  buffer: string;
  emitter: EventEmitter;
  info: TerminalInfo;
};

export function createTerminalManager(
  buildSpec: BuildSpec = defaultBuildSpec,
  onData?: (key: string, text: string) => void,
  onExit?: (key: string) => void,
  wrapSpec?: SpecWrapper,
  extraEnv?: ExtraEnv,
): TerminalManager {
  const sessions = new Map<string, Session>();

  // One place where a spec is settled, so the wrapper cannot be bypassed by
  // the override path. Mirrored in ptyDaemon/manager.ts.
  const resolveSpec = (key: string, cwd: string, override?: SpawnSpec, extraEnvKeys?: string[]): SpawnSpec => {
    const spec = override ?? buildSpec(cwd);
    return wrapSpec && !isSetupKey(key) ? wrapSpec(cwd, spec, extraEnvKeys) : spec;
  };

  function spawn(key: string, cwd: string, override?: SpawnSpec, size?: { cols: number; rows: number }, opts?: EnsureOptions): Session {
    const spec = resolveSpec(key, cwd, override, opts?.env ? Object.keys(opts.env) : undefined);
    const term = pty.spawn(spec.file, spec.args, {
      name: 'xterm-256color',
      // spawn at the requesting client's real size when known: resize
      // messages sent during connection setup can be lost, and a CLI that
      // painted at 80x24 stays wrong until something else triggers a resize
      cols: size?.cols ?? 80,
      rows: size?.rows ?? 24,
      cwd,
      // Identity the agent registry minted for this key (agent id, scope,
      // token) rides on top of the shared session env. sessionEnv stays pure.
      env: spawnEnv(key, cwd, extraEnv, opts?.env),
    });
    const session: Session = {
      pty: term,
      buffer: '',
      emitter: new EventEmitter(),
      info: { status: 'running', pid: term.pid, exitCode: null },
    };
    session.emitter.setMaxListeners(0);
    term.onData((data) => {
      session.buffer = appendTail(session.buffer, data);
      session.emitter.emit('data', data);
      onData?.(key, data);
    });
    term.onExit(({ exitCode }) => {
      session.info.status = 'exited';
      session.info.exitCode = exitCode;
      session.info.pid = null;
      session.emitter.emit('exit', exitCode);
      onExit?.(key);
    });
    sessions.set(key, session);
    return session;
  }

  return {
    async ensure(key, cwd, spec, size, opts) {
      let s = sessions.get(key);
      if (!s || s.info.status === 'exited') s = spawn(key, cwd, spec, size, opts);
      return { ...s.info };
    },
    write(key, data) {
      const s = sessions.get(key);
      if (s && s.info.status === 'running') s.pty.write(data);
    },
    resize(key, cols, rows) {
      const s = sessions.get(key);
      // Already that size (clients re-send it on every layout frame): skip.
      if (s && s.info.status === 'running' && (s.pty.cols !== cols || s.pty.rows !== rows)) {
        try { s.pty.resize(cols, rows); } catch { /* ignore invalid dims */ }
      }
    },
    snapshot(key) {
      return sessions.get(key)?.buffer ?? '';
    },
    snapshotTail(key) {
      return sessions.get(key)?.buffer ?? '';
    },
    subscribe(key, cb) {
      const s = sessions.get(key);
      if (!s) return () => {};
      s.emitter.on('data', cb);
      return () => s.emitter.off('data', cb);
    },
    onExit(key, cb) {
      const s = sessions.get(key);
      if (!s) return () => {};
      s.emitter.on('exit', cb);
      return () => s.emitter.off('exit', cb);
    },
    status(key) {
      return sessions.get(key)?.info ?? { status: 'exited', pid: null, exitCode: null };
    },
    kill(key) {
      const s = sessions.get(key);
      if (!s || s.info.status !== 'running') return;
      const pid = s.info.pid;
      try { s.pty.kill(); } catch { /* already gone */ } // SIGHUP: graceful for shells
      // Some interactive CLIs (notably Claude Code) survive SIGHUP, so the pty
      // never exits and the session lingers as "running". Escalate: if it's
      // still alive after a grace period, SIGKILL the whole process group —
      // negative pid reaches the session's children (e.g. MCP servers) too.
      if (pid == null) return;
      setTimeout(() => {
        if (sessions.get(key) !== s || s.info.status !== 'running') return; // exited cleanly / replaced
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
        }
      }, 2_000);
    },
    killUnder(pathPrefix) {
      const under = pathPrefix.endsWith('/') ? pathPrefix : pathPrefix + '/';
      for (const [key, s] of sessions) {
        // Keys may carry a mode suffix after a NUL (e.g. "<path>\0shell");
        // match on the worktree-path portion so all of a worktree's sessions
        // are cleaned up together.
        const worktreePath = key.split('\0')[0]!;
        if ((worktreePath === pathPrefix || worktreePath.startsWith(under)) && s.info.status === 'running') {
          try { s.pty.kill(); } catch { /* ignore */ }
        }
      }
    },
    liveSessions() {
      const out: LiveSession[] = [];
      for (const [key, s] of sessions) {
        if (s.info.status !== 'running' || isRunKey(key) || isSetupKey(key)) continue;
        out.push(parseSessionKey(key));
      }
      return out;
    },
  };
}
