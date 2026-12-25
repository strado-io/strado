import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertOwnedByAnyWorkspace } from './ownership.js';

const Body = z.object({
  path: z.string().min(1),
});

// Focus heartbeat from the web app: fired while a worktree-scoped view
// (terminal tab, Files tab, diff view) is open in a focused window.
// Covers reading/reviewing time that produces no keystrokes or file saves.
export async function registerActivityRoutes(app: FastifyInstance) {
  app.post('/api/activity/beat', async (req) => {
    const { path: target } = Body.parse(req.body);
    await assertOwnedByAnyWorkspace(app, target);
    app.deps.activity.touch(target);
    return { ok: true };
  });

  // Zero a worktree's tracked time (memory + file), e.g. after a ticket is
  // re-scoped or a worktree gets reused for new work.
  app.delete<{ Params: { encodedPath: string } }>('/api/activity/:encodedPath', async (req, reply) => {
    const target = req.params.encodedPath;
    await assertOwnedByAnyWorkspace(app, target);
    app.deps.activity.remove(target);
    await app.deps.activity.flush();
    app.deps.bus.emit('worktrees', { type: 'worktree.updated', data: { path: target, activitySeconds: 0 } });
    return reply.code(204).send();
  });
}
