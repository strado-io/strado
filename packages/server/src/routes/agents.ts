import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const AliasBody = z.object({ alias: z.string().nullable() });

/** Workspace-scoped UI routes. No auth, like every other /api/w route today. */
export async function registerAgentScopedRoutes(app: FastifyInstance): Promise<void> {
  app.get('/agents', async (req) => {
    return { agents: await app.deps.agents.list(req.workspace!.id) };
  });

  app.put<{ Params: { agentId: string } }>('/agents/:agentId/alias', async (req) => {
    const { alias } = AliasBody.parse(req.body);
    // Fastify/find-my-way already decodes path params — decoding again here
    // is a double-decode, and a malformed sequence like "%zz" (perfectly
    // valid as an already-decoded param) throws URIError, turning a routine
    // NOT_FOUND into an unhandled 500.
    return { agent: await app.deps.agents.setAlias(req.workspace!.id, req.params.agentId, alias) };
  });
}
