import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { freePort } from '../helpers/run';
import { addWorktree, appWithRepo, closeApp, tempRepo, type App } from '../helpers/app';

// Two worktrees of one repo, both configured for the SAME port (the repo's
// fixed origin), run side by side behind the dev proxy.

let tmp: string;
let repo: string;
let app: App;
let proxyPort: number;
const worktrees: string[] = [];

function get(port: number, host: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/', headers: { host } }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      })
      .on('error', reject);
  });
}

const enc = (p: string) => encodeURIComponent(p);

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo({
    'server.js': "const n=require('path').basename(process.cwd());require('http').createServer((q,s)=>s.end(n)).listen(process.env.PORT,'127.0.0.1',()=>console.log('up'));",
  }));
  proxyPort = await freePort();
  const { app: built, worktreesDir } = await appWithRepo({ tmp, repo }, {
    startCommand: 'node server.js', defaultPort: proxyPort, devProxy: { host: 'dev.strado.test', port: proxyPort },
  });
  app = built;
  for (const name of ['FD-1_alpha', 'FD-2_beta']) {
    worktrees.push(await addWorktree(app, repo, path.join(worktreesDir, name), proxyPort));
  }
});

afterEach(async () => {
  for (const wt of worktrees.splice(0)) {
    await app.inject({ method: 'POST', url: `/api/w/default/worktrees/${enc(wt)}/stop` }).catch(() => undefined);
  }
  await closeApp(app, tmp);
});

describe('dev proxy routes', () => {
  it('runs two worktrees configured for the same port, each on its own subdomain', async () => {
    const ports: number[] = [];
    for (const wt of worktrees) {
      const res = await app.inject({ method: 'POST', url: `/api/w/default/worktrees/${enc(wt)}/start` });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      // moved off the proxy's port onto a private one
      expect(body.port).not.toBe(proxyPort);
      ports.push(body.port);
    }
    expect(new Set(ports).size).toBe(2);

    const statusOf = async (wt: string) =>
      (await app.inject({ method: 'GET', url: `/api/w/default/worktrees/${enc(wt)}/status` })).json();
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const all = await Promise.all(worktrees.map(statusOf));
      if (all.every((s) => s.status === 'running')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const alpha = await statusOf(worktrees[0]!);
    expect(alpha.status).toBe('running');
    expect(alpha.proxyUrl).toBe(`http://fd-1-alpha.dev.strado.test:${proxyPort}`);
    expect((await statusOf(worktrees[1]!)).status).toBe('running');

    expect(await get(proxyPort, 'fd-1-alpha.dev.strado.test')).toEqual({ status: 200, body: 'FD-1_alpha' });
    expect(await get(proxyPort, 'fd-2-beta.dev.strado.test')).toEqual({ status: 200, body: 'FD-2_beta' });

    // the new private port is persisted, so it stays stable across restarts
    const rows = (await app.inject({ method: 'GET', url: '/api/w/default/worktrees' })).json();
    const list = (Array.isArray(rows) ? rows : rows.worktrees) as { path: string; meta: { port: number } | null }[];
    expect(list.find((r) => r.path === worktrees[0])?.meta?.port).toBe(ports[0]);

    // a stopped worktree answers 502 instead of hanging
    await app.inject({ method: 'POST', url: `/api/w/default/worktrees/${enc(worktrees[1]!)}/stop` });
    expect((await get(proxyPort, 'fd-2-beta.dev.strado.test')).status).toBe(502);

    // deleting it frees its hostname for another worktree
    const del = await app.inject({ method: 'DELETE', url: `/api/w/default/worktrees/${enc(worktrees[1]!)}?force=true` });
    await app.deps.jobs.wait(del.json().jobId);
    expect((await get(proxyPort, 'fd-2-beta.dev.strado.test')).status).toBe(404);
  }, 30_000);
});
