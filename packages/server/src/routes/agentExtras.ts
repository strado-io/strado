// Settings → Skills, the Hooks and Plugins tabs: one read-only list.
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../errors.js';
import type { RunnerFetch } from '../services/runnerFetch.js';
import { listExtras } from '../services/extras/index.js';
import type { ExtrasList } from '../services/extras/types.js';

export async function registerAgentExtrasRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  app.get<{ Querystring: { worktree?: string; host?: string } }>('/api/agent-extras', async (req): Promise<ExtrasList> => {
    const { host, worktree } = req.query;
    // The machine named answers for itself. `host` stays behind, or it would forward again.
    if (host && host !== 'local') return runnerFetch.fetch<ExtrasList>(host, `/api/agent-extras${worktree ? `?worktree=${encodeURIComponent(worktree)}` : ''}`);
    if (worktree && !path.isAbsolute(worktree)) throw new AppError('VALIDATION', 'worktree must be a full path');
    return listExtras({ home: app.deps.agentHomeDir, worktree: worktree && path.resolve(worktree) });
  });
}
