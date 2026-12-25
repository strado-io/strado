import { describe, it, expect, afterEach } from 'vitest';
import { sessionEnv } from './terminalManager.js';

const saved = { ...process.env };
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

describe('sessionEnv', () => {
  it('does not export this instance\'s identity into the session, but keeps the sanctioned interface', () => {
    process.env.STRADO_HOME = '/Users/x/.strado-dev';
    process.env.STRADO_CONFIG_DIR = '/Users/x/.strado-dev/config';
    process.env.STRADO_PROFILE = 'dev';
    process.env.PORT = '7877';
    process.env.STRADO_EMBEDS = '1';
    process.env.STRADO_WEB_DIST = '/Applications/Strado.app/Contents/Resources/web';
    process.env.STRADO_HOOKS_DIR = '/Applications/Strado.app/Contents/Resources/server/hooks';
    process.env.STRADO_CDP_PORT = '9222';
    process.env.STRADO_INPROC_PTY = '1';

    const env = sessionEnv('claude:1', '/tmp/wt');

    // The instance's identity must not leak — a session that runs
    // `STRADO_PROFILE=dev npm run dev -w packages/server` (or any other
    // nested Strado launch) must resolve its own profile, not inherit this
    // instance's identity, hooks, web dist, or CDP port.
    expect(env).not.toHaveProperty('STRADO_HOME');
    expect(env).not.toHaveProperty('STRADO_CONFIG_DIR');
    expect(env).not.toHaveProperty('STRADO_PROFILE');
    expect(env).not.toHaveProperty('PORT');
    expect(env).not.toHaveProperty('STRADO_EMBEDS');
    expect(env).not.toHaveProperty('STRADO_WEB_DIST');
    expect(env).not.toHaveProperty('STRADO_HOOKS_DIR');
    expect(env).not.toHaveProperty('STRADO_CDP_PORT');

    // STRADO_INPROC_PTY is deliberately inherited — it is a test/break-glass
    // toggle, not an instance-identity var.
    expect(env.STRADO_INPROC_PTY).toBe('1');

    // The sanctioned interface — computed by sessionEnv itself, not
    // inherited via the spread — must keep working.
    expect(env.STRADO_WORKTREE).toBe('/tmp/wt');
    expect(env.STRADO_STATUS_PORT).toBe('7877');
    expect(env.STRADO_SERVER).toBe('http://127.0.0.1:7877');
    expect(env.STRADO_SESSION_ID).toBe('1');
    expect(env.STRADO_SESSION_MODE).toBe('claude');
    expect(env.STRADO_AGENT_BIN_DIR).toMatch(/server\/hooks\/bin$/);
    expect(env.STRADO_CLAUDE_HOOK).toMatch(/server\/hooks\/claude-status-hook\.mjs$/);
    expect(env.STRADO_SHELL_BOOTSTRAP).toMatch(/server\/hooks\/strado-shell-bootstrap$/);
    expect(env.STRADO_INNER_SHELL).toBeTruthy();
  });

  it('identifies generic Shell sessions for namespaced agent statuses', () => {
    const env = sessionEnv('/tmp/wt\0shell:3', '/tmp/wt');
    expect(env.STRADO_SESSION_ID).toBe('3');
    expect(env.STRADO_SESSION_MODE).toBe('shell');
  });

  it('strips this instance/tab\'s own agent identity out of the spread', () => {
    process.env.STRADO_AGENT_ID = 'claude-1@outer';
    process.env.STRADO_SCOPE_ID = 'default';
    process.env.STRADO_AGENT_TOKEN = 'outer';
    const env = sessionEnv('claude:1', '/tmp/wt');
    // The outer tab's own identity must never leak into a nested session
    // (Strado-inside-Strado): extraEnv is the only sanctioned path in.
    expect(env).not.toHaveProperty('STRADO_AGENT_ID');
    expect(env).not.toHaveProperty('STRADO_SCOPE_ID');
    expect(env).not.toHaveProperty('STRADO_AGENT_TOKEN');
  });
});
