import { FastifyInstance } from 'fastify';

export async function registerMiscRoutes(app: FastifyInstance) {
  app.post<{ Params: { encodedPath: string } }>(
    '/worktrees/:encodedPath/refresh-git',
    async (req) => {
      const target = decodeURIComponent(req.params.encodedPath);
      const result = await app.deps.status.status(target);
      app.deps.bus.emit('worktrees', {
        type: 'worktree.updated',
        data: { path: target, gitStatus: result },
      });
      return result;
    },
  );
}
