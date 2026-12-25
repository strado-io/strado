import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readJiraConfig, writeJiraConfig, testJiraConfig } from '../services/jira.js';
import { AppError } from '../errors.js';
import { hasFeature } from '../services/entitlements.js';

// Jira is a Pro (cloud) feature that runs locally, so the plan gate lives here.
// Issues are served by /api/tickets (tickets.ts).
// Workspace-agnostic (credentials are per machine, not per workspace).
export async function registerJiraRoutes(app: FastifyInstance) {
  app.get('/api/jira/status', async () => {
    // Called on Dashboard mount — degrade to "not configured" for a Free org
    // rather than erroring, so the board simply shows no Jira.
    if (!(await hasFeature('jira'))) return { configured: false, baseUrl: null };
    const cfg = await readJiraConfig();
    return { configured: cfg !== null, baseUrl: cfg?.baseUrl ?? null };
  });

  // The token never leaves this machine: reads report only its presence.
  app.get('/api/jira/config', async () => {
    const cfg = await readJiraConfig();
    return { baseUrl: cfg?.baseUrl ?? null, email: cfg?.email ?? null, hasToken: cfg !== null };
  });

  app.post('/api/jira/config', async (req) => {
    if (!(await hasFeature('jira'))) throw new AppError('VALIDATION', 'Jira requires a Pro plan');
    const Body = z.object({
      baseUrl: z.string().url(),
      email: z.string().email(),
      apiToken: z.string().min(1),
    });
    const body = Body.parse(req.body);
    // A trailing slash in the base URL breaks path joins downstream.
    const result = await writeJiraConfig({ ...body, baseUrl: body.baseUrl.replace(/\/+$/, '') });
    return { ok: true, accountName: result.accountName };
  });

  app.post('/api/jira/config/test', async () => {
    if (!(await hasFeature('jira'))) throw new AppError('VALIDATION', 'Jira requires a Pro plan');
    return { ok: true, ...(await testJiraConfig()) };
  });
}
