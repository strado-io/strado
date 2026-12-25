import { FastifyInstance } from 'fastify';
import { AppError } from '../errors.js';
import { installSpec } from '../services/toolCheck.js';
import { createToolInstaller } from '../services/toolInstall.js';

// First-run environment probe: which external CLIs exist on this machine.
// Cached (services/toolCache.ts) until `?fresh=1` or an install from here.
export async function registerEnvCheckRoutes(app: FastifyInstance) {
  const installer = createToolInstaller(app.deps.bus);

  app.get<{ Querystring: { fresh?: string } }>('/api/env-check', async (req) => {
    return { tools: await app.deps.toolCache({ fresh: req.query.fresh === '1' }) };
  });

  // Onboarding installs a prerequisite in place. The body carries a tool id and
  // nothing else — the argv lives in toolCheck's TOOLS table, so no caller can
  // choose what runs. Output arrives on /events/env-install.
  app.post<{ Params: { id: string } }>('/api/env-check/install/:id', async (req) => {
    const { id } = req.params;
    if (!installSpec(id)) {
      throw new AppError('VALIDATION', `${id} cannot be installed from here`);
    }
    if (!installer.start(id)) {
      throw new AppError('PROCESS_ALREADY_RUNNING', `an install for ${id} is already running`);
    }
    return { started: true };
  });

  app.delete<{ Params: { id: string } }>('/api/env-check/install/:id', async (req) => {
    installer.cancel(req.params.id);
    return { cancelled: true };
  });
}
