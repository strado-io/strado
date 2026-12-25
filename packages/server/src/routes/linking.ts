import { owningRepo } from '../services/worktreeRoot.js';
import path from 'node:path';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { linkNodeModules, relinkNodeModules, unlinkNodeModules } from '../services/nodeModulesLink.js';
import { detectNodeModules } from '../services/nodeModulesStatus.js';
import type { WorkspaceStores } from '../workspaceRegistry.js';

const LinkBody = z.object({
  sourceWorktree: z.string().min(1),
  replace: z.boolean().optional(),
});

async function resolveProjectDir(
  stores: WorkspaceStores,
  target: string,
  homeStateDir: string,
): Promise<{ projectDir: string; projectSubdir: string | null }> {
  const repo = owningRepo(await stores.repos.list(), target, homeStateDir);
  const projectDir = repo.projectSubdir ? path.join(target, repo.projectSubdir) : target;
  return { projectDir, projectSubdir: repo.projectSubdir };
}

async function emitNodeModulesUpdate(
  app: FastifyInstance,
  target: string,
  projectSubdir: string | null,
) {
  const nodeModules = await detectNodeModules(target, projectSubdir);
  app.deps.bus.emit('worktrees', {
    type: 'worktree.updated',
    data: { path: target, nodeModules },
  });
}

export async function registerLinkingRoutes(app: FastifyInstance) {
  // relink drops the link that is there and never touches a real node_modules;
  // link with `replace` moves whatever is there aside.
  for (const verb of ['link', 'relink'] as const) {
    app.post<{ Params: { encodedPath: string } }>(`/worktrees/:encodedPath/${verb}`, async (req) => {
      const stores = req.workspace!.stores;
      const target = req.params.encodedPath;
      const body = LinkBody.parse(req.body);
      const { projectDir, projectSubdir } = await resolveProjectDir(stores, target, app.deps.homeStateDir);
      const source = await resolveProjectDir(stores, body.sourceWorktree, app.deps.homeStateDir);
      const dirs = { sourceProjectDir: source.projectDir, targetProjectDir: projectDir };
      const result = verb === 'relink'
        ? await relinkNodeModules(dirs)
        : await linkNodeModules({ ...dirs, replace: body.replace ?? false });
      await stores.state
        .patch(target, { linkedFrom: body.sourceWorktree, linkedAt: new Date().toISOString() })
        .catch(() => undefined);
      await emitNodeModulesUpdate(app, target, projectSubdir);
      return result;
    });
  }

  app.post<{ Params: { encodedPath: string } }>(
    '/worktrees/:encodedPath/unlink',
    async (req, reply) => {
      const stores = req.workspace!.stores;
      const target = req.params.encodedPath;
      const { projectDir, projectSubdir } = await resolveProjectDir(stores, target, app.deps.homeStateDir);
      await unlinkNodeModules(projectDir);
      await stores.state.patch(target, { linkedFrom: null, linkedAt: null }).catch(() => undefined);
      await emitNodeModulesUpdate(app, target, projectSubdir);
      return reply.code(204).send();
    },
  );
}
