// Settings → Skills: finding, adding, switching and removing plugins of the
// coding agents. What is run and written is decided in services/extras.
import { PassThrough } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { addPlugin, checkRef, removePlugin, switchPlugin } from '../services/extras/pluginChange.js';
import { pluginCatalog } from '../services/extras/pluginCatalog.js';
import { PluginError } from '../services/extras/program.js';
import type { ExtraChange, PluginCatalog } from '../services/extras/types.js';
import type { RunnerFetch } from '../services/runnerFetch.js';
import type { SkillAgentId } from '../services/skills/types.js';

const Agent = z.enum(['claude', 'codex', 'opencode', 'pi']);
const CatalogQuery = z.object({ agent: Agent, search: z.string().max(200).default(''), host: z.string().optional() });
const NewBody = z.object({ agent: Agent, ref: z.string().min(1).max(500) }).strict();
const SwitchBody = z.object({ on: z.boolean() }).strict();
const Id = z.string().max(4096).regex(/^(?:claude|codex|opencode|pi):[^\x00-\x1f\x7f]+$/);

/** A little more than the machine itself gives each: two changes in a row, or one list (which the app itself waits 30 seconds for). */
const CHANGE_MS = 7 * 60_000;
const LIST_MS = 28_000;
/** The relay and the app both give up on an answer that hasn't begun within 30 seconds. */
export const PATIENCE = { quietMs: 10_000 };

const remote = (host: string | undefined): host is string => !!host && host !== 'local';
/** The runner answers this same route about its own files, so `host` stays behind. */
function forwarded(url: string): string {
  const u = new URL(url, 'http://internal');
  u.searchParams.delete('host');
  return `${u.pathname}${u.search}`;
}
function read<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError('VALIDATION', "Strado can't do that: the request isn't complete.");
  return r.data;
}

/** A quick answer goes out as usual. A slow one begins with spaces, which JSON allows, so nobody hangs up. */
async function patiently(reply: FastifyReply, agent: SkillAgentId, work: Promise<ExtraChange>): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const quick = await Promise.race([work, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PATIENCE.quietMs); })]).finally(() => clearTimeout(timer));
  if (quick) return quick;
  const body = new PassThrough();
  body.write(' ');
  const beat = setInterval(() => body.write(' '), PATIENCE.quietMs);
  body.on('close', () => clearInterval(beat));
  void work
    // Too late for an error status.
    .catch((err: unknown): ExtraChange => ({ results: [{ agent, ok: false, error: err instanceof AppError ? err.message : "That didn't work." }] }))
    .then((done) => { clearInterval(beat); if (!body.destroyed) body.end(JSON.stringify(done)); });
  return reply.type('application/json; charset=utf-8').send(body);
}

type Query = { host?: string };
export async function registerAgentPluginsRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  const ctx = { get home() { return app.deps.agentHomeDir; } };
  const agentOf = (id: string) => id.slice(0, id.indexOf(':')) as SkillAgentId;

  app.get('/api/agent-plugins/catalog', async (req): Promise<PluginCatalog> => {
    const { agent, search, host } = read(CatalogQuery, req.query);
    if (remote(host)) return runnerFetch.fetch(host, forwarded(req.url), { timeoutMs: LIST_MS });
    try { return await pluginCatalog(ctx, agent, search); } catch (err) {
      // SHELL_FAILED would lose its words on the way from a runner.
      if (err instanceof PluginError) throw new AppError('VALIDATION', err.message);
      throw err;
    }
  });

  app.post<{ Querystring: Query }>('/api/agent-plugins', async (req, reply) => {
    const body = read(NewBody, req.body);
    checkRef(body.agent, body.ref);
    return patiently(reply, body.agent, remote(req.query.host)
      ? runnerFetch.fetch<ExtraChange>(req.query.host, forwarded(req.url), { method: 'POST', body, timeoutMs: CHANGE_MS }) : addPlugin(ctx, body));
  });

  app.put<{ Params: { id: string }; Querystring: Query }>('/api/agent-plugins/:id', async (req, reply) => {
    const id = read(Id, req.params.id);
    const body = read(SwitchBody, req.body);
    return patiently(reply, agentOf(id), remote(req.query.host)
      ? runnerFetch.fetch<ExtraChange>(req.query.host, forwarded(req.url), { method: 'PUT', body, timeoutMs: CHANGE_MS }) : switchPlugin(ctx, id, body.on));
  });

  app.delete<{ Params: { id: string }; Querystring: Query }>('/api/agent-plugins/:id', async (req, reply) => {
    const id = read(Id, req.params.id);
    return patiently(reply, agentOf(id), remote(req.query.host)
      ? runnerFetch.fetch<ExtraChange>(req.query.host, forwarded(req.url), { method: 'DELETE', timeoutMs: CHANGE_MS }) : removePlugin(ctx, id));
  });
}
