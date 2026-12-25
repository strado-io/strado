import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellKey } from '../../src/services/terminalManager';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ app } = await appWithRepo({ tmp, repo }));
});

afterEach(() => closeApp(app, tmp));

describe('POST /api/pi/status', () => {
  it('keys status by sessionId and aggregates across sessions', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/pi/status',
      payload: { cwd: repo, status: 'working', sessionId: '2' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/pi/status',
      payload: { cwd: repo, status: 'waiting' }, // session 1 (default)
    });
    expect(app.deps.piStatus.get(repo)).toBe('working');
    expect(app.deps.piStatus.sessions(repo)).toEqual({ '2': 'working', '1': 'idle' });
  });

  it('maps a Strado tab to Pi session metadata', async () => {
    await app.inject({
      method: 'POST', url: '/api/pi/status',
      payload: {
        cwd: repo, status: 'waiting', sessionId: '2', providerSessionId: 'pi-id',
        transcriptPath: '/tmp/pi-id.jsonl',
      },
    });
    expect(await app.deps.agentSessions.get('pi', repo, '2')).toMatchObject({
      providerSessionId: 'pi-id', transcriptPath: '/tmp/pi-id.jsonl',
    });
  });

  it('surfaces piStatusById on the worktrees listing', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/pi/status',
      payload: { cwd: repo, status: 'waiting', sessionId: '2' },
    });
    const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
    const row = res.json().worktrees.find((w: any) => w.path === repo);
    expect(row.piStatusById).toEqual({ '2': 'idle' });
    expect(row.piSessions).toEqual([]);
  });

  it('accepts a Shell-hosted agent session and drops it on close', async () => {
    await app.inject({ method: 'POST', url: '/api/pi/status', payload: { cwd: repo, status: 'waiting', sessionId: 'shell:4' } });
    expect(app.deps.piStatus.sessions(repo)['shell:4']).toBe('idle');
    const res = await app.inject({ method: 'POST', url: '/api/pi/status', payload: { cwd: repo, status: 'closed', sessionId: 'shell:4' } });
    expect(res.statusCode).toBe(200);
    expect(app.deps.piStatus.sessions(repo)).not.toHaveProperty('shell:4');
  });

  it('a Shell that exits with no tab attached drops the agent it hosted (the next Shell 4 is a plain shell)', async () => {
    const key = shellKey(repo, '4');
    await app.deps.terminal.ensure(key, repo, { file: 'sleep', args: ['30'] });
    // The launcher registered Pi, then the shell was killed with it: no 'closed' ever came.
    await app.inject({ method: 'POST', url: '/api/pi/status', payload: { cwd: repo, status: 'waiting', sessionId: 'shell:4' } });
    app.deps.terminal.kill(key);
    await vi.waitFor(() => expect(app.deps.piStatus.sessions(repo)).not.toHaveProperty('shell:4'));
  });

  it('a finished turn is idle, not "needs you", and says when it finished', async () => {
    const post = (body: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/pi/status', payload: { cwd: repo, sessionId: '7', ...body } });
    await post({ status: 'idle' });
    expect(app.deps.piStatus.finishedAt(repo, '7')).toBeNull();
    await post({ status: 'waiting' });
    expect(app.deps.piStatus.sessions(repo)['7']).toBe('idle');
    expect(app.deps.piStatus.finishedAt(repo, '7')).toBeGreaterThan(0);
  });

  it('a blocking prompt is "needs you"', async () => {
    await app.inject({ method: 'POST', url: '/api/pi/status', payload: { cwd: repo, status: 'waiting', prompt: true, sessionId: '7' } });
    expect(app.deps.piStatus.sessions(repo)['7']).toBe('waiting');
    expect(app.deps.piStatus.finishedAt(repo, '7')).toBeNull();
  });
});
