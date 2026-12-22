// Settings → Skills: adding, changing and removing hooks of the coding agents.
// Which files are touched is decided in services/extras/hookChange.ts; a client
// only ever names a moment, an agent or a hook from the list.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { addHook, editHook, removeHook } from '../services/extras/hookChange.js';
import { probeOpencodeStandalone } from '../services/opencodeLaunch.js';
import type { RunnerFetch } from '../services/runnerFetch.js';

// What the list shows of a command, so that every one saved here can be changed here.
const Command = z.string().max(4000, 'That command is too long. Put it in a script and run the script.');
const Tools = z.enum(['any', 'edit', 'shell']).optional();
const Moment = z.enum(['start', 'message', 'before-tool', 'permission', 'after-tool', 'finish', 'end']);
const Agents = z.array(z.enum(['claude', 'codex', 'opencode', 'pi'])).min(1, 'Pick at least one agent.').max(4);
const NewBody = z.union([
  z.object({ moment: Moment, tools: Tools, agents: Agents, copy: z.string().min(1).max(64) }).strict(),
  z.object({ moment: Moment, tools: Tools, agents: Agents, command: Command }).strict(),
]);
const EditBody = z.object({ command: Command, tools: Tools }).strict();

type Query = { host?: string };
const remote = (host: string | undefined): host is string => !!host && host !== 'local';
/** The runner answers this same route about its own files, so `host` stays behind. */
function forwarded(url: string): string {
  const u = new URL(url, 'http://internal');
  u.searchParams.delete('host');
  return `${u.pathname}${u.search}`;
}
/** Only our own words: zod's can quote what was sent, and that can be a secret. */
function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const all = r.error.issues.flatMap((i) => (i.code === 'invalid_union' ? i.unionErrors.flatMap((e) => e.issues) : [i]));
  throw new AppError('VALIDATION', all.find((i) => /^(?:Pick|That command)/.test(i.message))?.message ?? 'That hook can’t be saved: something in the form is missing.');
}

export async function registerAgentHooksRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  const ctx = { get home() { return app.deps.agentHomeDir; }, opencode2: probeOpencodeStandalone };

  app.post<{ Querystring: Query }>('/api/agent-hooks', async (req) => {
    const body = read(NewBody, req.body);
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'POST', body });
    return addHook(ctx, body);
  });

  app.put<{ Params: { id: string }; Querystring: Query }>('/api/agent-hooks/:id', async (req) => {
    const body = read(EditBody, req.body);
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'PUT', body });
    return editHook(ctx, req.params.id, body);
  });

  app.delete<{ Params: { id: string }; Querystring: Query }>('/api/agent-hooks/:id', async (req) => {
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'DELETE' });
    return removeHook(ctx, req.params.id);
  });
}
