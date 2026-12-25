import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ app } = await appWithRepo({ tmp, repo }));
});

afterEach(() => closeApp(app, tmp));

describe('POST /api/activity/beat', () => {
  it('accepts a known worktree path and beats its activity clock', async () => {
    const touch = vi.spyOn(app.deps.activity, 'touch');
    const res = await app.inject({
      method: 'POST',
      url: '/api/activity/beat',
      payload: { path: repo },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(touch).toHaveBeenCalledWith(repo);
  });

  it('rejects a path no repo owns', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/activity/beat',
      payload: { path: '/etc' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('activitySeconds shows up on the worktrees listing', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/w/default/worktrees' });
    const row = res.json().worktrees.find((w: any) => w.path === repo);
    expect(row.activitySeconds).toBe(0);
  });
});

describe('DELETE /api/activity/:encodedPath', () => {
  it('zeroes tracked time and emits a worktree update', async () => {
    const events: any[] = [];
    app.deps.bus.on('worktrees', (e) => events.push(e));
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/activity/${encodeURIComponent(repo)}`,
    });
    expect(res.statusCode).toBe(204);
    expect(app.deps.activity.get(repo)).toBe(0);
    expect(events).toContainEqual({
      type: 'worktree.updated',
      data: { path: repo, activitySeconds: 0 },
    });
  });

  it('rejects a path no repo owns', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/api/activity/${encodeURIComponent('/etc')}` });
    expect(res.statusCode).toBe(404);
  });
});
