import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { HUMAN_AGENT_ID, TASKS_ENV } from '../services/intercomSchema.js';
import type { AgentSummary } from '../services/agentRegistry.js';

/** One agent that is blocked on the person. `id` changes when what it asks
 * changes, so a client can tell a new ask from one it already announced. */
export type AttentionNeed = AttentionAgent & { id: string; kind: 'call' | 'permission' | 'input'; title: string };
type AttentionAgent = { agentId: string; name: string; mode: string; sessionId: string; worktreePath: string; worktreeName: string };

/**
 * Who needs the person, in EVERY workspace: the workspace switcher's counts
 * and the notifications for work you are not looking at. Only this signal
 * crosses workspaces; everything else stays under /api/w/:wsId.
 */
export async function registerAttentionRoutes(app: FastifyInstance): Promise<void> {
  const finishedAt = (a: AgentSummary): number | null => {
    const { claudeStatus, codexStatus, opencodeStatus, piStatus, antigravityStatus } = app.deps;
    const stores = { claude: claudeStatus, codex: codexStatus, opencode: opencodeStatus, pi: piStatus, antigravity: antigravityStatus };
    if (a.mode !== 'shell') return stores[a.mode].finishedAt(a.worktreePath, a.sessionId);
    const at = Object.values(stores).map((s) => s.finishedAt(a.worktreePath, `shell:${a.sessionId}`)).filter((t): t is number => t !== null);
    return at.length ? Math.max(...at) : null;
  };

  // Without its database the intercom has no calls, but prompts still count.
  const openCalls = (scopeId: string) => {
    if (process.env[TASKS_ENV] === '0') return [];
    try {
      return app.deps.intercom.listEscalations(scopeId, { status: 'open', limit: 200 }).filter((e) => e.to === HUMAN_AGENT_ID);
    } catch { return []; }
  };

  app.get('/api/attention', async () => {
    const workspaces = await app.deps.workspaces.list();
    return {
      workspaces: await Promise.all(workspaces.map(async (ws) => {
        const agents = (await app.deps.agents.list(ws.id)).filter((a) => a.live);
        const calls = openCalls(ws.id);
        const needs: AttentionNeed[] = [];
        const finished: (AttentionAgent & { at: number })[] = [];
        for (const a of agents) {
          const who: AttentionAgent = {
            agentId: a.agentId, name: a.alias ?? a.agentId.split('@')[0]!, mode: a.mode, sessionId: a.sessionId,
            worktreePath: a.worktreePath, worktreeName: path.basename(a.worktreePath),
          };
          const call = calls.find((e) => e.from.agentId === a.agentId);
          const [ask] = app.deps.agentControl.approvals(ws.id, a.agentId);
          if (call) needs.push({ ...who, id: call.id, kind: 'call', title: call.title });
          else if (ask) needs.push({ ...who, id: ask.id, kind: 'permission', title: ask.title });
          else if (a.lifecycle === 'needs_input') needs.push({ ...who, id: `input:${a.agentId}`, kind: 'input', title: 'needs your input' });
          const at = finishedAt(a);
          if (at !== null) finished.push({ ...who, at });
        }
        return { id: ws.id, name: ws.name, needs, finished };
      })),
    };
  });
}
