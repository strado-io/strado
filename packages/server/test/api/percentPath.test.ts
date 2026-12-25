import { afterEach, beforeEach, expect, it } from 'vitest';
import { appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo({ 'README.md': 'x' }, '100% a%20b'));
  ({ app } = await appWithRepo({ tmp, repo }));
});
afterEach(() => closeApp(app, tmp));

// The router has already decoded the path; decoding it again throws on a lone
// % and turns %20 into a space.
it.each([
  ['GET', '/status', 200],
  ['GET', '/logs', 200],
  ['GET', '/git/changes', 200],
  ['GET', '/kb/files', 200],
  ['GET', '/files/list', 200],
  ['GET', '/sessions/shell/busy', 200],
  ['DELETE', '/sessions/shell', 204],
  ['POST', '/refresh-git', 200],
  ['POST', '/unlink', 204],
  ['PATCH', '', 200],
] as const)('a folder with a percent sign in its name: %s %s', async (method, route, status) => {
  const res = await app.inject({
    method, url: `/api/w/default/worktrees/${encodeURIComponent(repo)}${route}`, ...(method === 'PATCH' ? { payload: { note: 'n' } } : {}),
  });
  expect(res.statusCode, res.body).toBe(status);
});

it('its tracked time can be cleared', async () => {
  const res = await app.inject({ method: 'DELETE', url: `/api/activity/${encodeURIComponent(repo)}` });
  expect(res.statusCode).toBe(204);
});
