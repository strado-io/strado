// Settings → Skills: find, create, edit, share and remove skills across the
// agents. Device-global like agentConfig.ts, and forwarded to a runner the same way.
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { isRemote, stripHost, type RunnerFetch } from '../services/runnerFetch.js';
import { AGENTS } from '../services/skills/facts.js';
import { createSkill, readSkill, removeSkill, saveSkill, useSkill } from '../services/skills/change.js';
import { listSkills, type Where } from '../services/skills/list.js';
import type { SkillsList } from '../services/skills/types.js';
import { assertOwnedByAnyWorkspace } from './ownership.js';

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


export async function registerAgentSkillsRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  /** Only folders of a repo Strado knows: these routes read and write there. */
  async function whereFor(worktree: string | undefined): Promise<Where> {
    const home = app.deps.agentHomeDir;
    if (!worktree) return { home };
    if (path.resolve(worktree) !== worktree) throw new AppError('VALIDATION', 'The project folder has to be a full path.');
    await assertOwnedByAnyWorkspace(app, worktree, 'Strado doesn\'t know this project. Add its repository first.');
    return { home, worktree };
  }

  app.get<{ Querystring: Query }>('/api/agent-skills', async (req): Promise<SkillsList> => {
    if (isRemote(req.query.host)) return runnerFetch.fetch(req.query.host, stripHost(req.url));
    const where = await whereFor(req.query.worktree);
    const [found, { entries }] = await Promise.all([app.deps.toolCache(), listSkills(where)]);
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
