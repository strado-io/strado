import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { claudeKey, createTerminalManager, shellKey } from '../../src/services/terminalManager';
import { appWithRepo, closeApp, listen, tempRepo, type App, type Deps } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;
let baseUrl: string;
let deps: Deps;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ deps, app } = await appWithRepo({ tmp, repo }, {}, (d) => {
    // A fake interactive program, so tests don't depend on `claude`; it gets the registry's identity env.
    d.terminal = createTerminalManager(() => ({ file: 'cat', args: [] }), undefined, undefined, undefined, d.agents.envFor);
  }));

  baseUrl = `ws://127.0.0.1:${await listen(app)}`;
});

afterEach(() => closeApp(app, tmp));

function openSocket(query: string): Promise<WebSocket> {
  const ws = new WebSocket(`${baseUrl}/ws/terminal?${query}`);
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

/** All a refused socket says before it closes. */
function messagesUntilClose(query: string): Promise<string> {
  const ws = new WebSocket(`${baseUrl}/ws/terminal?${query}`);
  return new Promise((resolve) => {
    let acc = '';
    ws.on('message', (d) => { acc += d.toString(); });
    ws.on('close', () => resolve(acc));
  });
}
/** Longer than vi.waitFor's own second: the suite can saturate the CPU. */
const soon = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 5_000 });

describe('GET /ws/terminal', () => {
  /** The tab's identity env. The client's `open` fires as soon as the WS
   * handshake completes, before the handler's own async setup (workspace/repo
   * lookups, hook install) reaches register(). */
  const registered = (key: string) => soon(() => {
    const env = deps.agents.envFor(key, repo);
    expect(env.STRADO_AGENT_TOKEN).toBeTruthy();
    return env;
  });

  it('spawns a session and echoes input back', async () => {
    const q = `ws=default&path=${encodeURIComponent(repo)}`;
    const ws = await openSocket(q);
    let buf = '';
    ws.on('message', (d) => { buf += d.toString(); });
    ws.send(JSON.stringify({ type: 'data', data: 'ping\n' }));
    await soon(() => expect(buf).toContain('ping'));
    ws.close();
  });

  it('rejects an unknown workspace', async () => {
    const msg = await messagesUntilClose(`ws=nope&path=${encodeURIComponent(repo)}`);
    expect(msg).toContain('workspace');
  });

  it('says so for a kind of tab it doesn\'t know, instead of opening Claude', async () => {
    const msg = await messagesUntilClose(`ws=default&mode=newagent&path=${encodeURIComponent(repo)}`);
    expect(msg).toContain('can\'t open a "newagent" tab');
    expect(app.deps.terminal.liveSessions()).toEqual([]);
  });

  it('rejects a path no repo owns', async () => {
    const msg = await messagesUntilClose(`ws=default&path=${encodeURIComponent('/etc')}`);
    expect(msg.toLowerCase()).toContain('no repo');
  });

  it('installs Claude status hooks into the worktree on connect', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}`);
    const settingsFile = path.join(repo, '.claude', 'settings.local.json');
    const settings = JSON.parse(await soon(() => fs.readFile(settingsFile, 'utf8')));
    expect(settings.hooks.Stop[0].hooks[0].command).toContain('STRADO_CLAUDE_HOOK');

    const claudeJsonFile = process.env.STRADO_CLAUDE_JSON!;
    const entry: { command: string; args: string[] } = await soon(async () =>
      JSON.parse(await fs.readFile(claudeJsonFile, 'utf8')).projects[repo].mcpServers.strado);
    expect(entry.command).toBe('node');
    expect(entry.args[0]).toMatch(/\/hooks\/strado-mcp\.mjs$/);

    ws.close();
  });

  it('shell mode installs Claude and OpenCode status integrations', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}&mode=shell`);
    const claudeSettings = path.join(repo, '.claude', 'settings.local.json');
    const opencodePlugin = path.join(repo, '.opencode', 'plugin', 'strado-opencode-status.js');
    await soon(() => Promise.all([fs.access(claudeSettings), fs.access(opencodePlugin)]));
    expect(JSON.parse(await fs.readFile(claudeSettings, 'utf8')).hooks.UserPromptSubmit).toBeTruthy();
    expect(await fs.readFile(opencodePlugin, 'utf8')).toContain("'chat.message'");
    ws.close();
  });

  it('marks Enter as Codex working only while Codex is registered in that Shell', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}&mode=shell&session=2`);
    ws.send(JSON.stringify({ type: 'data', data: '\r' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(app.deps.codexStatus.get(repo)).toBeUndefined();

    await app.inject({
      method: 'POST',
      url: '/api/codex/status',
      payload: { cwd: repo, status: 'waiting', sessionId: 'shell:2' },
    });
    ws.send(JSON.stringify({ type: 'data', data: '\r' }));
    await soon(() => expect(app.deps.codexStatus.sessions(repo)['shell:2']).toBe('working'));
    ws.close();
  });

  it('Enter in an agent\'s own tab dismisses its open calls to the human (you answered in person)', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}&mode=claude&session=1`);
    const key = claudeKey(repo, '1');
    const env = await registered(key);
    const created = await app.inject({
      method: 'POST', url: '/api/intercom/escalations',
      headers: { authorization: `Bearer ${env.STRADO_AGENT_TOKEN}` },
      payload: { title: 'Hi! What can I help with?', body: 'Waiting on you.' },
    });
    expect(created.statusCode).toBe(201);
    const open = () => app.deps.intercom.listEscalations('default', { status: 'open' });
    expect(open()).toHaveLength(1);
    // Keystrokes without Enter leave it open.
    ws.send(JSON.stringify({ type: 'data', data: 'fix the header' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(open()).toHaveLength(1);
    ws.send(JSON.stringify({ type: 'data', data: '\r' }));
    await soon(() => expect(open()).toHaveLength(0));
    expect(app.deps.intercom.listEscalations('default')[0]!.status).toBe('dismissed');
    ws.close();
  });

  it('marks the worktree as having a Claude session in the listing', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}`);
    await soon(async () => {
      const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
      expect(res.json().worktrees.find((w: any) => w.path === repo)).toMatchObject({ hasClaudeSession: true, hasShellSession: false });
    });
    ws.close();
  });

  it('registers an execution on connect and releases on exit', async () => {
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}&mode=claude&session=1`);
    const key = claudeKey(repo, '1');
    const env = await registered(key);
    expect(env.STRADO_AGENT_ID).toBe('claude-1@repo');
    expect(env.STRADO_SCOPE_ID).toBe('default');
    expect(env.STRADO_AGENT_TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await deps.agents.list('default')).map((a) => a.agentId)).toContain('claude-1@repo');

    // Registered a moment before it is spawned: killing it in between does nothing.
    await soon(() => expect(app.deps.terminal.status(key).status).toBe('running'));
    app.deps.terminal.kill(key);
    await soon(() => expect(deps.agents.envFor(key, repo)).toEqual({}));
    ws.close();
  });

  /** Holds the handler in the middle of its setup until `go`. */
  function holdSetup() {
    const register = app.deps.agents.register;
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    const reached = new Promise<void>((r) => {
      app.deps.agents.register = async (o) => { r(); await gate; return register(o); };
    });
    return { reached, go };
  }

  it('keys typed while the agent is starting reach it', async () => {
    const { reached, go } = holdSetup();
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}`);
    let buf = '';
    ws.on('message', (d) => { buf += d.toString(); });
    await reached;
    ws.send(JSON.stringify({ type: 'data', data: 'early\n' }));
    await new Promise((r) => setTimeout(r, 100)); // it is at the server, with setup still held
    go();
    await soon(() => expect(buf).toContain('early'));
    ws.close();
  });

  it('a tab closed while the agent is starting leaves no subscriber behind', async () => {
    const { reached, go } = holdSetup();
    const subscribe = app.deps.terminal.subscribe;
    let subscribed = 0;
    const unsubscribed = vi.fn();
    app.deps.terminal.subscribe = (...args) => { subscribed++; const off = subscribe(...args); return () => { unsubscribed(); off(); }; };
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}`);
    await reached;
    ws.close();
    await soon(() => expect(app.websocketServer.clients.size).toBe(0));
    go();
    await soon(() => expect(subscribed).toBe(1));
    expect(unsubscribed).toHaveBeenCalledTimes(1);
  });

  it('logs a warning when agent register fails, but still spawns the terminal', async () => {
    const warn = vi.spyOn(app.log, 'warn');
    const originalRegister = app.deps.agents.register;
    app.deps.agents.register = async () => { throw new Error('boom'); };
    try {
      const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}`);
      let buf = '';
      ws.on('message', (d) => { buf += d.toString(); });
      ws.send(JSON.stringify({ type: 'data', data: 'ping\n' }));
      await soon(() => expect(buf).toContain('ping')); // register failure never blocks the terminal
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ err: expect.any(Error) }),
        expect.stringContaining('agent register failed'),
      );
      ws.close();
    } finally {
      app.deps.agents.register = originalRegister;
      warn.mockRestore();
    }
  });

  it('the manager receives the identity env at spawn time', async () => {
    // Capture what the manager's extraEnv hook returned when it spawned the
    // session: the route must register BEFORE ensure(), or it is empty.
    const seen: Array<{ key: string; env: Record<string, string> }> = [];
    deps.terminal = createTerminalManager(
      () => ({ file: 'cat', args: [] }),
      undefined, undefined, undefined,
      (key, cwd) => {
        const env = deps.agents.envFor(key, cwd);
        seen.push({ key, env });
        return env;
      },
    );
    const ws = await openSocket(`ws=default&path=${encodeURIComponent(repo)}&mode=shell&session=2`);
    const key = shellKey(repo, '2');
    const spawn = await soon(() => {
      const s = seen.find((x) => x.key === key);
      expect(s).toBeDefined();
      return s!;
    });
    expect(spawn.env.STRADO_AGENT_ID).toBe('shell-2@repo');
    expect(spawn.env.STRADO_SCOPE_ID).toBe('default');
    expect(spawn.env.STRADO_AGENT_TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/);
    ws.close();
  });
});
