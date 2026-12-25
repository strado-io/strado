import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addWorktree, appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

let tmp: string;
let repo: string;
let worktreesDir: string;
let app: App;
let worktree: string;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ app, worktreesDir } = await appWithRepo({ tmp, repo }, { startCommand: 'node server.js', defaultPort: 9500 }));
  worktree = await addWorktree(app, repo, path.join(worktreesDir, 'FD-1_hi'), 9555);
  await fs.writeFile(
    path.join(worktree, 'server.js'),
    "const p=process.env.PORT;console.log('serve on http://localhost:'+p);setInterval(()=>{},1e6);",
  );
});

afterEach(async () => {
  await app
    .inject({ method: 'POST', url: `/api/w/default/worktrees/${encodeURIComponent(worktree)}/stop` })
    .catch(() => undefined);
  await closeApp(app, tmp);
});

describe('process routes', () => {
  it('a run command with an env file that the command does not name: the file is injected', async () => {
    // What detection produces for any project with a .env: a run command with
    // envFile and a command that never mentions it.
    await fs.writeFile(path.join(worktree, '.env'), 'GREETING=hello-from-env\n');
    await fs.writeFile(
      path.join(worktree, 'server.js'),
      "console.log('greeting='+process.env.GREETING);setInterval(()=>{},1e6);",
    );
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/w/default/repos/r',
      payload: { runCommands: [{ id: 'dev', name: 'dev', command: 'node server.js', envFile: '.env' }] },
    });
    expect(patched.statusCode).toBe(200);

    const start = await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(worktree)}/start`,
    });
    expect(start.statusCode).toBe(200);

    const logsUrl = `/api/w/default/worktrees/${encodeURIComponent(worktree)}/logs?tail=50`;
    const deadline = Date.now() + 10_000;
    let lines: string[] = [];
    while (!lines.some((l) => l.includes('greeting=hello-from-env')) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      lines = (await app.inject({ method: 'GET', url: logsUrl })).json().lines;
    }
    expect(lines.some((l) => l.includes('greeting=hello-from-env'))).toBe(true);
  });

  it('a second start leaves a server that is up on its port alone', async () => {
    await fs.writeFile(path.join(worktree, 'server.js'), "require('http').createServer((q,s)=>s.end('up')).listen(process.env.PORT,'127.0.0.1');");
    const url = `/api/w/default/worktrees/${encodeURIComponent(worktree)}`;
    await app.inject({ method: 'POST', url: `${url}/start` });
    await vi.waitFor(() => expect(app.deps.proc.status(worktree).status).toBe('running'), { timeout: 10_000 });
    const second = await app.inject({ method: 'POST', url: `${url}/start` });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('PROCESS_ALREADY_RUNNING');
    expect(await (await fetch('http://127.0.0.1:9555')).text()).toBe('up');
    expect(app.deps.proc.status(worktree).status).toBe('running');
  });

  it('returns PROCESS_ALREADY_RUNNING on double start', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(worktree)}/start`,
    });
    const second = await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(worktree)}/start`,
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('PROCESS_ALREADY_RUNNING');
  });
});
