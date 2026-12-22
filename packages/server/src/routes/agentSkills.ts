// Settings → Skills: find, create, edit, share and remove skills across the
// agents. Device-global like agentConfig.ts, and forwarded to a runner the same way.
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { assertPathUnder } from '../paths.js';
import type { RunnerFetch } from '../services/runnerFetch.js';
import { AGENTS } from '../services/skills/facts.js';
import { createSkill, readSkill, removeSkill, saveSkill, useSkill } from '../services/skills/change.js';
import { listSkills, type Where } from '../services/skills/list.js';
import type { SkillsList } from '../services/skills/types.js';
import { checkTools, type ToolStatus } from '../services/toolCheck.js';
import { INSTALL_CHANNEL, type InstallEvent } from '../services/toolInstall.js';
import { findOwningRepo, worktreeRootsFor } from '../services/worktreeRoot.js';

// Room for a text that is too long, so that change.ts can say so in words.
const bodyLimit = 8 * 1024 * 1024;
const AgentId = z.enum(['claude', 'codex', 'opencode', 'pi']);
// What is wrong with a name or description is said by change.ts too.
const CreateBody = z.object({
  name: z.string(), description: z.string(), instructions: z.string(), agents: z.array(AgentId), worktree: z.string().min(1).optional(),
});
const SaveBody = z.object({ text: z.string(), rev: z.string().min(1) });
const UseBody = z.object({ on: z.boolean() });

type Query = { host?: string; worktree?: string };
type One = { Params: { id: string }; Querystring: Query };

const isRemote = (host: string | undefined): host is string => !!host && host !== 'local';
// The runner answers this same route itself; a `host` left in would make it forward again.
function stripHost(url: string): string {
  const parsed = new URL(url, 'http://internal');
  parsed.searchParams.delete('host');
  return `${parsed.pathname}${parsed.search}`;
}

export async function registerAgentSkillsRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  // The probe starts a login shell per tool, so it runs once; an install updates it.
  let tools: Promise<ToolStatus[]> | null = null;
  app.deps.bus.on(INSTALL_CHANNEL, (evt) => {
    if ((evt as InstallEvent).type === 'done') tools = null;
  });
  const probe = () => tools ??= checkTools().catch((err: unknown) => { tools = null; throw err; });

  /** Only folders of a repo Strado knows: these routes read and write there. */
  async function whereFor(worktree: string | undefined): Promise<Where> {
    const home = app.deps.agentHomeDir;
    if (!worktree) return { home };
    if (path.resolve(worktree) !== worktree) throw new AppError('VALIDATION', 'The project folder has to be a full path.');
    for (const ws of await app.deps.workspaces.list()) {
      const repos = await (await app.deps.registry.get(ws.id)).repos.list();
      const repo = findOwningRepo(repos, worktree, app.deps.homeStateDir, { includeRepoRoot: true });
      if (!repo) continue;
      try {
        assertPathUnder(worktree, [repo.path, ...worktreeRootsFor(app.deps.homeStateDir, repo)]);
        return { home, worktree };
      } catch { /* another workspace may have it */ }
    }
    throw new AppError('NOT_FOUND', 'Strado doesn\'t know this project. Add its repository first.');
  }

  app.get<{ Querystring: Query }>('/api/agent-skills', async (req): Promise<SkillsList> => {
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url));
    const where = await whereFor(req.query.worktree);
    const [found, { entries }] = await Promise.all([probe(), listSkills(where)]);
    return {
      agents: AGENTS.map((a) => ({ ...a, installed: found.find((t) => t.id === a.id)?.found ?? false })),
      skills: entries.map((e) => e.skill),
    };
  });

  app.post<{ Querystring: Query }>('/api/agent-skills', { bodyLimit }, async (req) => {
    const body = CreateBody.parse(req.body);
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url), { method: 'POST', body });
    const { home } = await whereFor(body.worktree);
    return { skill: await createSkill(home, body) };
  });

  app.get<One>('/api/agent-skills/:id', async (req) => {
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url));
    return readSkill(await whereFor(req.query.worktree), req.params.id);
  });

  app.put<One>('/api/agent-skills/:id', { bodyLimit }, async (req) => {
    const body = SaveBody.parse(req.body);
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url), { method: 'PUT', body });
    return saveSkill(await whereFor(req.query.worktree), req.params.id, body.text, body.rev);
  });

  app.put<{ Params: { id: string; agent: string }; Querystring: Query }>('/api/agent-skills/:id/agents/:agent', async (req) => {
    const agent = AgentId.parse(req.params.agent);
    const body = UseBody.parse(req.body);
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url), { method: 'PUT', body });
    return { skill: await useSkill(await whereFor(req.query.worktree), req.params.id, agent, body.on) };
  });

  app.delete<One>('/api/agent-skills/:id', async (req) => {
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url), { method: 'DELETE' });
    const backup = await removeSkill(await whereFor(req.query.worktree), req.params.id, path.join(app.deps.homeStateDir, 'skill-backups'));
    return { backup };
  });
}
