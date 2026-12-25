import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeKey } from '../../src/services/terminalManager';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ app } = await appWithRepo({ tmp, repo }));
});

afterEach(() => closeApp(app, tmp));

describe('POST /api/claude/status', () => {
  it('maps a Strado tab to Claude session metadata', async () => {
    await app.inject({
      method: 'POST', url: '/api/claude/status',
      payload: {
        cwd: repo, status: 'waiting', sessionId: '2', providerSessionId: 'claude-id',
        transcriptPath: '/tmp/claude-id.jsonl',
      },
    });
    expect(await app.deps.agentSessions.get('claude', repo, '2')).toMatchObject({
      providerSessionId: 'claude-id', transcriptPath: '/tmp/claude-id.jsonl',
    });
  });

  it('accepts a known worktree cwd, stores status, emits on the bus', async () => {
    const events: any[] = [];
    app.deps.bus.on('worktrees', (e) => events.push(e));

    const res = await app.inject({
      method: 'POST',
      url: '/api/claude/status',
      payload: { cwd: repo, status: 'working' },
    });

    expect(res.statusCode).toBe(200);
    expect(app.deps.claudeStatus.get(repo)).toBe('working');
    expect(events).toContainEqual({
      type: 'worktree.updated',
      data: { path: repo, claudeStatus: 'working', claudeStatusById: { '1': 'working' } },
    });
  });

  it('keys status by sessionId and aggregates across sessions', async () => {
    const events: any[] = [];
    app.deps.bus.on('worktrees', (e) => events.push(e));

    await app.inject({
      method: 'POST',
      url: '/api/claude/status',
      payload: { cwd: repo, status: 'working', sessionId: '2' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/claude/status',
      payload: { cwd: repo, status: 'waiting' }, // session 1 (default)
    });

    expect(app.deps.claudeStatus.get(repo)).toBe('working'); // session 2 still working
    expect(events.at(-1).data.claudeStatusById).toEqual({ '2': 'working', '1': 'waiting' });
  });

  it('accepts a Shell-hosted agent session and drops it on close', async () => {
    await app.inject({ method: 'POST', url: '/api/claude/status', payload: { cwd: repo, status: 'waiting', sessionId: 'shell:2' } });
    expect(app.deps.claudeStatus.sessions(repo)['shell:2']).toBe('waiting');
    const res = await app.inject({ method: 'POST', url: '/api/claude/status', payload: { cwd: repo, status: 'closed', sessionId: 'shell:2' } });
    expect(res.statusCode).toBe(200);
    expect(app.deps.claudeStatus.sessions(repo)).not.toHaveProperty('shell:2');
  });

  it('rejects a cwd no repo owns', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/claude/status',
      payload: { cwd: '/etc', status: 'idle' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('surfaces claudeStatus on the worktrees listing', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/claude/status',
      payload: { cwd: repo, status: 'waiting' },
    });
    const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
    const row = res.json().worktrees.find((w: any) => w.path === repo);
    expect(row.claudeStatus).toBe('waiting');
    expect(row.claudeStatusById).toEqual({ '1': 'waiting' });
  });

  it('lists live claude session ids on the worktrees listing', async () => {
    // Two live Claude sessions (id 1 = bare-path key, id 2 = suffixed key).
    const sleep = { file: 'sleep', args: ['30'] };
    await app.deps.terminal.ensure(repo, repo, sleep);
    await app.deps.terminal.ensure(claudeKey(repo, '2'), repo, sleep);
    const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
    const row = res.json().worktrees.find((w: any) => w.path === repo);
    expect(row.claudeSessions).toEqual(['1', '2']);
    expect(row.hasClaudeSession).toBe(true);
    app.deps.terminal.killUnder(repo);
  });
});
