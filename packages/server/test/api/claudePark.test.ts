import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { claudeKey, createTerminalManager, type SpawnSpec } from '../../src/services/terminalManager';
import { createParkStore, PARK_BANNER } from '../../src/services/claudePark';
import { appWithRepo, closeApp, listen, tempRepo, type App, type Deps } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;
let deps: Deps;
let baseUrl: string;
let spawned: SpawnSpec[];

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  spawned = [];
  ({ deps, app } = await appWithRepo({ tmp, repo }, {}, (d) => {
    // Record what WOULD have been spawned, then run `cat` instead of claude.
    d.terminal = createTerminalManager(
      () => ({ file: 'claude', args: [] }),
      undefined,
      undefined,
      (_cwd, spec) => { spawned.push(spec); return { file: 'cat', args: [] }; },
    );
  }));
  baseUrl = `ws://127.0.0.1:${await listen(app)}`;
});

afterEach(() => closeApp(app, tmp));

const park = (sessionId = '1') =>
  deps.parked.add({ path: repo, sessionId, providerSessionId: 'conv-123', parkedAt: new Date().toISOString() });

function connect(extra = ''): Promise<{ ws: WebSocket; text: () => string; closed: Promise<void> }> {
  const ws = new WebSocket(`${baseUrl}/ws/terminal?ws=default&path=${encodeURIComponent(repo)}${extra}`);
  let acc = '';
  ws.on('message', (d) => { acc += d.toString(); });
  const closed = new Promise<void>((r) => ws.once('close', () => r()));
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, text: () => acc, closed }));
    ws.once('error', reject);
  });
}

const spawnedOne = () => vi.waitFor(() => expect(spawned).toHaveLength(1), { timeout: 5_000 });

async function row() {
  const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
  return res.json().worktrees.find((w: { path: string }) => w.path === repo);
}

describe('parked Claude tabs', () => {
  it('keeps a parked tab listed and flagged', async () => {
    park('2');
    const r = await row();
    expect(r.claudeSessions).toEqual(['2']);
    expect(r.parkedClaudeSessions).toEqual(['2']);
    expect(r.hasClaudeSession).toBe(true);
  });

  it('a plain attach gets the parked notice and spawns nothing', async () => {
    park();
    const c = await connect();
    await c.closed;
    expect(c.text()).toContain(PARK_BANNER);
    expect(spawned).toEqual([]);
    expect(deps.terminal.status(claudeKey(repo, '1')).status).not.toBe('running');
  });

  it('resume=1 reopens the same conversation and un-parks the tab', async () => {
    park();
    const c = await connect('&resume=1');
    await spawnedOne();
    expect(spawned[0]!.args.join(' ')).toContain("claude --resume 'conv-123'");
    expect(deps.parked.get(claudeKey(repo, '1'))).toBeNull();
    const r = await row();
    expect(r.parkedClaudeSessions).toEqual([]);
    expect(r.claudeSessions).toEqual(['1']);
    c.ws.close();
  });

  it('waking a tab parked while empty starts a fresh Claude', async () => {
    deps.parked.add({ path: repo, sessionId: '1', parkedAt: new Date().toISOString() });
    const plain = await connect();
    await plain.closed;
    expect(plain.text()).toContain('start Claude again');
    const c = await connect('&resume=1');
    await spawnedOne();
    expect(spawned[0]).toEqual({ file: 'claude', args: [] }); // the default spec, no --resume
    expect(deps.parked.get(claudeKey(repo, '1'))).toBeNull();
    c.ws.close();
  });

  it('an attached pane is told the session was parked, not that it exited', async () => {
    const c = await connect();
    await spawnedOne();
    park();
    deps.terminal.kill(claudeKey(repo, '1'));
    await c.closed;
    expect(c.text()).toContain(PARK_BANNER);
    expect(c.text()).not.toContain('[process exited');
  });

  it('closing a parked tab forgets it', async () => {
    park('2');
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/w/default/worktrees/${encodeURIComponent(repo)}/sessions/claude?id=2`,
    });
    expect(res.statusCode).toBe(204);
    expect(deps.parked.get(claudeKey(repo, '2'))).toBeNull();
    expect((await row()).claudeSessions).toEqual([]);
  });

  it('survives a restart through the parked-sessions file', async () => {
    park('3');
    // The write is queued, and a store reads its file once, when it is made.
    await vi.waitFor(() => expect(createParkStore(path.join(tmp, 'home', 'parked-sessions.json')).idsFor(repo)).toEqual(['3']), { timeout: 5_000 });
  });
});
