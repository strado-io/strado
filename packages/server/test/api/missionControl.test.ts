import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeKey } from '../../src/services/terminalManager';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

// Mission control over real HTTP: a Claude hook holds a permission request
// open while the TUI shows its own dialog, so the tests need a live socket
// they can cut, the way Claude cancels the hook when the tab answers first.

let tmp: string;
let repo: string;
let app: App;
let base: string;
let tok: string;
let agentId: string;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  const { app: built, deps } = await appWithRepo({ tmp, repo });
  app = built;
  await deps.terminal.ensure(claudeKey(repo, '1'), repo, { file: 'cat', args: [] });
  const reg = await deps.agents.register({ key: claudeKey(repo, '1'), cwd: repo, scopeId: 'default' });
  tok = reg.token;
  agentId = reg.agentId;
  base = await app.listen({ port: 0, host: '127.0.0.1' });
});

afterEach(async () => {
  app.deps.terminal.killUnder(tmp);
  await vi.waitFor(() => expect(app.deps.terminal.liveSessions().filter((s) => s.path.startsWith(tmp + path.sep))).toEqual([]), { timeout: 5000 });
  await closeApp(app, tmp);
});

const hook = (urlPath: string, body: unknown, signal?: AbortSignal) =>
  fetch(`${base}${urlPath}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify(body), signal });
const human = (urlPath: string, body: unknown = {}) =>
  fetch(`${base}/api/w/default${urlPath}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const station = async () => {
  const r = await fetch(`${base}/api/w/default/intercom/stations`);
  return ((await r.json()) as { stations: Array<Record<string, any>> }).stations.find((s) => s.agentId === agentId)!;
};
/** The station once it holds `n` requests. */
const holding = (n: number) => vi.waitFor(async () => {
  const s = await station();
  expect(s.approvals).toHaveLength(n);
  return s;
}, { timeout: 5_000 });

describe('mission control: permission requests waiting in the tab', () => {
  it('the station shows the request as needing you; answering in the tab (Claude cancels the hook) clears it', async () => {
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } }, ac.signal).catch(() => null);
    const s = await holding(1);
    expect(s.needsYou).toBe(true);
    expect(s.approvals[0]).toMatchObject({ kind: 'command', title: 'run a command', detail: 'rm -rf dist' });
    ac.abort();
    await held;
    await holding(0);
  });

  it('a Claude that leaves its hook running: its next tool, or its turn’s end, says it was answered', async () => {
    const ask = (helper?: string) => hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'ls' }, helper });
    const did = (body: object) => hook('/api/intercom/hook/activity', body);
    app.deps.claudeStatus.set(repo, 'waiting', '1');
    const first = ask();
    await holding(1);
    // Called together with the one that asks: no answer yet.
    await did({ phase: 'tool', tool_name: 'Read' });
    await holding(1);
    await new Promise((r) => setTimeout(r, 1_050));
    // A helper goes on, not the one that asks.
    await did({ phase: 'tool', tool_name: 'Read', helper: 'h1' });
    await holding(1);
    await did({ phase: 'tool', tool_name: 'Read' });
    await first;
    await holding(0);
    expect(app.deps.claudeStatus.sessions(repo)['1']).toBe('working');
    const last = ask();
    await holding(1);
    await did({ phase: 'stop', message: 'done' });
    await last;
    await holding(0);
  });

  it('a helper’s request does not hold its hook, and is open until the helper goes on or ends', async () => {
    const ask = () => hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'ls' }, helper: 'h1' });
    const did = (body: object) => hook('/api/intercom/hook/activity', body);
    expect((await ask()).status).toBe(200);
    await holding(1);
    await new Promise((r) => setTimeout(r, 1_050));
    await did({ phase: 'tool', tool_name: 'Read' });
    await did({ phase: 'stop', message: 'started it' });
    await did({ phase: 'stop', message: 'x', helper: 'h2' });
    await holding(1);
    await did({ phase: 'tool', tool_name: 'Read', helper: 'h1' });
    await holding(0);
    await ask();
    await holding(1);
    await did({ phase: 'stop', message: 'found it', helper: 'h1' });
    await holding(0);
  });

  it('a file is named relative to the worktree', async () => {
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Write', tool_input: { file_path: `${repo}/x.txt` } }, ac.signal).catch(() => null);
    const s = await holding(1);
    expect(s.approvals[0]).toMatchObject({ kind: 'file-change', title: 'write x.txt' });
    ac.abort();
    await held;
  });

  it('only the agent itself may hold a request', async () => {
    const noToken = await fetch(`${base}/api/intercom/hook/permission`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool_name: 'Bash' }) });
    expect(noToken.status).toBe(401);
  });

  it('a secret in the command never reaches the box', async () => {
    const fake = `${'sk-' + 'ant-'}api03-${'A'.repeat(40)}`;
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: `curl -H "x-api-key: ${fake}" https://api.example` } }, ac.signal).catch(() => null);
    const s = await holding(1);
    expect(JSON.stringify(s)).not.toContain(fake);
    ac.abort();
    await held;
  });
});

describe('mission control: the live line', () => {
  it('a tool start is the activity; the turn end clears it and keeps the final words', async () => {
    expect(await station()).toMatchObject({ activity: null, lastResult: null, approvals: [] });
    await hook('/api/intercom/hook/activity', { phase: 'tool', tool_name: 'Bash', tool_input: { command: 'npm test\n--watch' } });
    expect((await station()).activity).toMatchObject({ text: 'Bash: npm test' });
    await hook('/api/intercom/hook/activity', { phase: 'stop', message: 'All 40 tests pass.' });
    const s = await station();
    expect(s.activity).toBeNull();
    expect(s.lastResult).toMatchObject({ text: 'All 40 tests pass.' });
  });

  it('every change tells the hub to refetch (station.changed)', async () => {
    const seen: unknown[] = [];
    const off = app.deps.bus.on('intercom', (e) => { if (e.type === 'station.changed') seen.push(e.data); });
    await hook('/api/intercom/hook/activity', { phase: 'tool', tool_name: 'Read', tool_input: { file_path: `${repo}/a.md` } });
    off();
    expect(seen).toEqual([{ scopeId: 'default', agentId }]);
  });
});

describe('mission control: interrupt', () => {
  it('sends the agent\'s own Esc into its terminal', async () => {
    const write = vi.spyOn(app.deps.terminal, 'write');
    const r = await human(`/intercom/agents/${encodeURIComponent(agentId)}/interrupt`);
    expect(r.status).toBe(200);
    expect(write).toHaveBeenCalledWith(claudeKey(repo, '1'), '\x1b');
    expect((await human('/intercom/agents/nobody@x/interrupt')).status).toBe(404);
  });
});

describe('mission control: a Claude goes back to working once you answered', () => {
  const status = (st: string) => app.inject({ method: 'POST', url: '/api/claude/status', payload: { cwd: repo, status: st, sessionId: '1' } });
  const now = () => app.deps.claudeStatus.sessions(repo)['1'];

  it('answered in the tab', async () => {
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'ls' } }, ac.signal).then((r) => r.json()).catch(() => null);
    await holding(1);
    await status('waiting');
    expect(now()).toBe('waiting');
    ac.abort();
    await held;
    await vi.waitFor(() => expect(now()).toBe('working'));
  });

  it('the next tool also proves it, but not while another request is open', async () => {
    const tool = async () => (await hook('/api/intercom/hook/activity', { phase: 'tool', tool_name: 'Bash', tool_input: { command: 'ls' } })).json();
    await status('waiting');
    await tool();
    expect(now()).toBe('working');
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'ls' } }, ac.signal).then((r) => r.json()).catch(() => null);
    await holding(1);
    await status('waiting');
    await tool();
    expect(now()).toBe('waiting');
    ac.abort(); await held;
  });
});

describe('GET /api/attention: who needs you, in every workspace', () => {
  const attention = async () => (await (await fetch(`${base}/api/attention`)).json()) as { workspaces: { id: string; name: string; needs: Record<string, unknown>[]; finished: Record<string, unknown>[] }[] };

  it('still answers when the intercom database is not available', async () => {
    const real = app.deps.intercom.listEscalations;
    app.deps.intercom.listEscalations = () => { throw new Error('intercom unavailable'); };
    try { expect((await attention()).workspaces[0]!.needs).toEqual([]); } finally { app.deps.intercom.listEscalations = real; }
  });

  it('a held permission, then a finished turn, with where to go', async () => {
    const ac = new AbortController();
    const held = hook('/api/intercom/hook/permission', { tool_name: 'Bash', tool_input: { command: 'ls' } }, ac.signal).then((r) => r.json()).catch(() => null);
    await holding(1);
    const ws = (await attention()).workspaces.find((w) => w.id === 'default')!;
    expect(ws.needs).toEqual([expect.objectContaining({ kind: 'permission', title: 'run a command', agentId, name: 'claude-1', mode: 'claude', sessionId: '1', worktreePath: repo, worktreeName: 'repo' })]);
    expect(ws.finished).toEqual([]);
    ac.abort(); await held;
    app.deps.claudeStatus.set(repo, 'working');
    app.deps.claudeStatus.set(repo, 'idle');
    const after = (await attention()).workspaces.find((w) => w.id === 'default')!;
    expect(after.needs).toEqual([]);
    expect(after.finished).toEqual([expect.objectContaining({ agentId, at: expect.any(Number) })]);
  });
});
