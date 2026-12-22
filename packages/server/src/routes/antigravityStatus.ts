import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { shellKey } from '../services/terminalManager.js';

const Body = z.object({
  cwd: z.string().min(1),
  status: z.enum(['idle', 'closed']),
  sessionId: z.string().regex(/^shell:\d+$/),
});

/** An agy typed in a Shell tab opened or closed (hooks/strado-agent-launcher.mjs).
 * What it is doing comes from its own output (services/antigravityStatus.ts). */
export async function registerAntigravityStatusRoutes(app: FastifyInstance) {
  app.post('/api/antigravity/status', async (req) => {
    const { cwd, status, sessionId } = Body.parse(req.body);
    const store = app.deps.antigravityStatus;
    if (status === 'closed') store.remove(cwd, sessionId);
    else {
      const running = app.deps.terminal.status(shellKey(cwd, sessionId.slice('shell:'.length))).status === 'running';
      if (!running) throw new AppError('NOT_FOUND', 'no such shell tab');
      store.set(cwd, 'idle', sessionId, { finished: false });
      app.deps.activity.touch(cwd);
    }
    return { ok: true };
  });
}
