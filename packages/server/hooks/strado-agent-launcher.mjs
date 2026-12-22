#!/usr/bin/env node
// Shell-scoped launcher for agents typed inside a Strado Shell tab.
// It keeps the user's global config untouched, registers a namespaced status
// while the process is alive, and injects Codex's completion notifier and Pi's
// status extension. Antigravity needs nothing injected: it prints its status
// (AGY_CLI_OSC7501, set for every tab) and the server reads it.

import { spawn, spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hooksRoot = path.dirname(fileURLToPath(import.meta.url));
const launcherBin = path.join(hooksRoot, 'bin');

function shellSessionId() {
  const id = process.env.STRADO_SESSION_ID;
  return id ? `shell:${id}` : undefined;
}

function postOverSocket(socketPath, urlPath, body) {
  return new Promise((resolve) => {
    import('node:http').then(({ request }) => {
      const req = request(
        {
          socketPath,
          path: urlPath,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          timeout: 1000,
        },
        (res) => res.resume(),
      );
      req.on('timeout', () => req.destroy());
      req.on('error', resolve);
      req.on('close', resolve);
      req.end(body);
    }, resolve).catch(resolve);
  });
}

async function report(agent, status) {
  const cwd = process.env.STRADO_WORKTREE;
  const sessionId = shellSessionId();
  if (!cwd || !sessionId) return;
  const body = JSON.stringify({ cwd, status, sessionId });
  const route = `/api/${agent}/status`;
  const socketPath = process.env.STRADO_SERVER_SOCKET;
  if (socketPath) {
    await postOverSocket(socketPath, route, body);
    return;
  }
  const port = process.env.STRADO_STATUS_PORT || '7777';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    await fetch(`http://127.0.0.1:${port}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal,
    });
  } catch {
    // Agent launch must never depend on the dashboard being reachable.
  } finally {
    clearTimeout(timer);
  }
}

function realPathEnv() {
  const entries = (process.env.PATH ?? '').split(path.delimiter);
  // Last: where Antigravity's installer puts agy, which may not be on PATH.
  return [...entries.filter((entry) => !entry || path.resolve(entry) !== path.resolve(launcherBin)), path.join(homedir(), '.local', 'bin')]
    .join(path.delimiter);
}

// Pi's own commands (`pi update`, `pi install …`) are only recognised as the
// FIRST argument; anything in front turns them into a chat message. They are
// not a session either, so they run untouched and unregistered.
const PI_COMMANDS = new Set(['install', 'remove', 'uninstall', 'update', 'list', 'config', 'auth', 'mcp']);
// Antigravity's that are not a chat; `agentview` is one.
const AGY_COMMANDS = new Set(['acp', 'agent', 'agents', 'changelog', 'conversations', 'help', 'install', 'login', 'logout', 'mcp', 'mic-serve', 'models', 'plugin', 'plugins', 'remote-control', 'server', 'update', 'usage']);
const NOT_A_SESSION = { pi: PI_COMMANDS, antigravity: AGY_COMMANDS };
// The mode is what Strado calls it, the program what is typed.
const PROGRAM = { antigravity: 'agy' };

async function passThrough(agent, argv) {
  const child = spawn(agent, argv, { env: { ...process.env, PATH: realPathEnv() }, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      try { child.kill(signal); } catch { /* child already exited */ }
    });
  }
  process.exitCode = await new Promise((resolve) => {
    child.once('error', (err) => {
      process.stderr.write(`[strado] could not start ${agent}: ${err.message}\n`);
      resolve(127);
    });
    child.once('exit', (exitCode) => resolve(exitCode ?? 1));
  });
}

function opencodeHasStandalone(env) {
  try {
    const r = spawnSync('opencode', ['--help'], { env, encoding: 'utf8', timeout: 5000 });
    return /--standalone\b/.test(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  } catch {
    return false;
  }
}

export async function launchAgent(agent) {
  if (!['claude', 'codex', 'opencode', 'pi', 'antigravity'].includes(agent)) {
    throw new Error(`unsupported agent launcher: ${agent}`);
  }
  const program = PROGRAM[agent] ?? agent;
  if (NOT_A_SESSION[agent]?.has(process.argv[2] ?? '')) {
    await passThrough(program, process.argv.slice(2));
    return;
  }

  // Idle registers "this agent is currently open in the Shell". Its real
  // prompt/turn hook will move to working; closed clears the registration.
  await report(agent, 'idle');

  const env = { ...process.env, PATH: realPathEnv() };
  const argv = process.argv.slice(2);
  if (agent === 'codex') {
    const port = process.env.STRADO_STATUS_PORT || '7777';
    const cwd = process.env.STRADO_WORKTREE || process.cwd();
    const notify = `notify=${JSON.stringify([
      'node',
      path.join(hooksRoot, 'codex-notify-hook.mjs'),
      port,
      cwd,
    ])}`;
    argv.unshift('-c', notify);
  }
  // OpenCode 2.x runs the TUI against one shared background service, which
  // spawns MCP servers and plugins with ITS environment, not this Shell's, so
  // the strado MCP would have no tab identity. A private server inherits ours.
  // Only for the TUI (no subcommand), only when this opencode has the flag,
  // and never over a --server/--standalone the user chose.
  if (agent === 'opencode' && (argv.length === 0 || argv[0].startsWith('-'))
    && !argv.some((a) => a === '--server' || a.startsWith('--server=') || a === '--standalone')
    && opencodeHasStandalone(env)) {
    argv.unshift('--standalone');
  }
  // Pi has no ambient hook config to write: an extension is loaded by path, so
  // point this run at ours the same way a dedicated Pi tab does.
  if (agent === 'pi') {
    argv.unshift('-e', path.join(hooksRoot, 'strado-pi-status.ts'));
  }

  const child = spawn(program, argv, { env, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      try { child.kill(signal); } catch { /* child already exited */ }
    });
  }

  const code = await new Promise((resolve) => {
    child.once('error', (err) => {
      process.stderr.write(`[strado] could not start ${program}: ${err.message}\n`);
      resolve(127);
    });
    child.once('exit', (exitCode) => resolve(exitCode ?? 1));
  });
  await report(agent, 'closed');
  process.exitCode = code;
}
