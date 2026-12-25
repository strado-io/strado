import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { exec } from '../../src/shell';
import { buildApp, buildDeps } from '../../src/app';

export type Deps = Awaited<ReturnType<typeof buildDeps>>;
export type App = Awaited<ReturnType<typeof buildApp>>;

/** A git repo with one commit, in a temp directory of its own. */
export async function tempRepo(files: Record<string, string> = { 'pkg.json': '{}' }, name = 'repo') {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'strado-api-')));
  const repo = path.join(tmp, name);
  await fs.mkdir(repo);
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
    await fs.writeFile(path.join(repo, file), text);
  }
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  await exec('git', ['config', 'user.email', 'x@y.z'], { cwd: repo });
  await exec('git', ['config', 'user.name', 'x'], { cwd: repo });
  await exec('git', ['add', '.'], { cwd: repo });
  await exec('git', ['commit', '-q', '-m', 'i'], { cwd: repo });
  return { tmp, repo };
}

/** The app with its state under `tmp` and `repo` registered. `prepare` may change the deps first. */
export async function appWithRepo(
  { tmp, repo, ...options }: { tmp: string; repo: string } & Parameters<typeof buildDeps>[0],
  config: { id?: string; startCommand?: string; defaultPort?: number; [key: string]: unknown } = {},
  prepare?: (deps: Deps) => void,
) {
  const deps = await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'home'), ...options });
  prepare?.(deps);
  const app = await buildApp(deps);
  const payload = { id: 'r', name: 'R', path: repo, projectSubdir: null, startCommand: 'true', defaultPort: 9100, ...config };
  const res = await app.inject({ method: 'POST', url: '/api/w/default/repos', payload });
  if (res.statusCode !== 200) throw new Error(`could not register the repo: ${res.body}`);
  const worktreesDir = path.join(tmp, 'home', 'worktrees', payload.id);
  await fs.mkdir(worktreesDir, { recursive: true });
  return { deps, app, worktreesDir };
}

/** A git worktree on a branch named like its folder, adopted when `port` is given. */
export async function addWorktree(app: App, repo: string, target: string, port?: number): Promise<string> {
  const name = path.basename(target);
  await exec('git', ['-C', repo, 'worktree', 'add', target, '-b', name, 'main']);
  if (port !== undefined) {
    await app.inject({
      method: 'POST',
      url: `/api/w/default/worktrees/${encodeURIComponent(target)}/adopt`,
      payload: { repoId: 'r', ticketId: name.split('_')[0], title: name, port },
    });
  }
  return target;
}

export async function listen(app: App): Promise<number> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  return (app.server.address() as AddressInfo).port;
}

export async function closeApp(app: App, tmp: string): Promise<void> {
  await app.close();
  // State files are flushed on their own queues, so one can land while rm walks the folder.
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}
