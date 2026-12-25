import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';
import { owningRepo } from '../services/worktreeRoot.js';

/** `:encodedPath`, checked to belong to a repo of the request's workspace. The router has decoded it. */
export async function ownedTarget(app: FastifyInstance, req: FastifyRequest): Promise<string> {
  const target = (req.params as { encodedPath: string }).encodedPath;
  owningRepo(await req.workspace!.stores.repos.list(), target, app.deps.homeStateDir);
  return target;
}

/** For routes outside a workspace: refuses a path that no workspace's repo owns.
 *
 * Matched lexically, not via fs.realpath: a path a hook reports is taken to be
 * the string its PTY was launched with. A worktree under a symlinked root,
 * reported resolved, would not match. */
export async function assertOwnedByAnyWorkspace(app: FastifyInstance, target: string, message = `no repo owns ${target}`): Promise<void> {
  for (const ws of await app.deps.workspaces.list()) {
    const repos = await (await app.deps.registry.get(ws.id)).repos.list();
    try {
      owningRepo(repos, target, app.deps.homeStateDir);
      return;
    } catch { /* another workspace may have it */ }
  }
  throw new AppError('NOT_FOUND', message);
}
