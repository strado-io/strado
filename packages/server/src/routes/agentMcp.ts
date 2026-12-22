// Settings → Skills → MCP: every agent's MCP servers, and changes to the
// person's own. Which files are touched is decided in services/mcpServers;
// a client only ever names a server and an agent.
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { createMcp, editMcp, listMcp, MCP_AGENTS, removeMcp, switchMcp } from '../services/mcpServers/index.js';
import type { McpAgentId } from '../services/mcpServers/types.js';
import type { RunnerFetch } from '../services/runnerFetch.js';
import { checkTools, type ToolStatus } from '../services/toolCheck.js';
import { INSTALL_CHANNEL, type InstallEvent } from '../services/toolInstall.js';
import { findOwningRepo } from '../services/worktreeRoot.js';

const Agent = z.enum(MCP_AGENTS as [McpAgentId, ...McpAgentId[]]);
const Text = z.string().max(16_384);
const Given = z.union([z.object({ text: Text }).strict(), z.object({ keep: z.string().max(256) }).strict()]);
const Named = z.array(z.object({ name: z.string().min(1).max(256), value: Given })).max(100);
const Settings = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), command: Given, args: z.array(Given).max(200), env: Named, cwd: Given.optional() }),
  z.object({ kind: z.literal('remote'), transport: z.enum(['http', 'sse', 'ws']), url: Given, headers: Named }),
]);
const NewBody = z.object({ name: z.string().max(200), settings: Settings, agents: z.array(Agent).max(4) });
const EditBody = z.object({ from: Agent, settings: Settings, agents: z.array(z.object({ id: Agent, rev: z.string().max(64) })).min(1).max(4) });
const SwitchBody = z.object({ on: z.boolean(), from: Agent.optional() });

type Query = { host?: string; worktree?: string; agents?: string };
const remote = (host: string | undefined): host is string => !!host && host !== 'local';
/** The runner answers this same route about its own files, so `host` stays behind. */
function forwarded(url: string): string {
  const u = new URL(url, 'http://internal');
  u.searchParams.delete('host');
  return `${u.pathname}${u.search}`;
}
/** zod's own message can quote what was sent, and that can be a secret. */
function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new AppError('VALIDATION', `That can’t be saved: check ${r.error.issues[0]?.path.join('.') || 'the form'}.`);
  return r.data;
}

export async function registerAgentMcpRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  const ctx = { get home() { return app.deps.agentHomeDir; } };
  let tools: Promise<ToolStatus[]> | null = null;
  app.deps.bus.on(INSTALL_CHANNEL, (evt) => { if ((evt as InstallEvent).type === 'done') tools = null; });
  const found = async () => { tools ??= checkTools(); try { return await tools; } catch (err) { tools = null; throw err; } };

  async function known(worktree: string): Promise<string> {
    // `..` in it would get past a check by prefix.
    if (path.resolve(worktree) === worktree) for (const ws of await app.deps.workspaces.list()) {
      const { repos } = await app.deps.registry.get(ws.id);
      if (findOwningRepo(await repos.list(), worktree, app.deps.homeStateDir, { includeRepoRoot: true })) return worktree;
    }
    throw new AppError('NOT_FOUND', 'Strado doesn’t know that project.');
  }

  app.get<{ Querystring: Query }>('/api/agent-mcp', async (req) => {
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url));
    const worktree = req.query.worktree ? await known(req.query.worktree) : undefined;
    const all = await found();
    return listMcp({ home: ctx.home, worktree }, (id) => all.find((t) => t.id === id)?.found ?? false);
  });

  app.post<{ Querystring: Query }>('/api/agent-mcp', async (req) => {
    const body = read(NewBody, req.body);
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'POST', body });
    return createMcp(ctx, body);
  });

  app.put<{ Params: { name: string }; Querystring: Query }>('/api/agent-mcp/:name', async (req) => {
    const body = read(EditBody, req.body);
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'PUT', body });
    return editMcp(ctx, req.params.name, body);
  });

  app.put<{ Params: { name: string; agent: string }; Querystring: Query }>('/api/agent-mcp/:name/agents/:agent', async (req) => {
    const agent = read(Agent, req.params.agent);
    const body = read(SwitchBody, req.body);
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'PUT', body });
    return switchMcp(ctx, req.params.name, agent, body.on, body.from);
  });

  app.delete<{ Params: { name: string }; Querystring: Query }>('/api/agent-mcp/:name', async (req) => {
    const agents = read(z.array(Agent).min(1), (req.query.agents ?? '').split(',').filter(Boolean));
    if (remote(req.query.host)) return runnerFetch.fetch(req.query.host, forwarded(req.url), { method: 'DELETE' });
    return removeMcp(ctx, req.params.name, agents);
  });
}
