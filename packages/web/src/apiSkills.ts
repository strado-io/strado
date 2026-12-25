// Settings → Skills. The types are the server's own; only `import type` /
// `export type`, so none of the server's code reaches this package.
import { query, request, send } from './api';
import type { NewSkill, Skill, SkillAgentId, SkillDetail, SkillsList } from '../../server/src/services/skills/types.js';
import type { ExtraChange, ExtrasList, HookEdit, NewHook, NewPlugin, PluginCatalog } from '../../server/src/services/extras/types.js';

export type * from '../../server/src/services/skills/types.js';
export type * from '../../server/src/services/extras/types.js';

type Where = { worktree?: string; host?: string };
const one = (id: string) => `/api/agent-skills/${encodeURIComponent(id)}`;

export const skillsApi = {
  list: (where: Where = {}) => request<SkillsList>(`/api/agent-skills${query(where)}`),
  read: (id: string, where: Where = {}) => request<SkillDetail>(`${one(id)}${query(where)}`),
  create: (body: NewSkill, host?: string) =>
    request<{ skill: Skill }>(`/api/agent-skills${query({ host })}`, send('POST', body)),
  save: (id: string, body: { text: string; rev: string }, where: Where = {}) =>
    request<SkillDetail>(`${one(id)}${query(where)}`, send('PUT', body)),
  /** Turn it on or off for one agent. */
  use: (id: string, agent: SkillAgentId, on: boolean, where: Where = {}) =>
    request<{ skill: Skill }>(`${one(id)}/agents/${agent}${query(where)}`, send('PUT', { on })),
  /** Moves it to a backup folder; `backup` says where. */
  remove: (id: string, where: Where = {}) => request<{ backup: string }>(`${one(id)}${query(where)}`, { method: 'DELETE' }),
};
const hook = (id: string) => `/api/agent-hooks/${encodeURIComponent(id)}`;
const plugin = (id: string) => `/api/agent-plugins/${encodeURIComponent(id)}`;
export const extrasApi = {
  list: (where: Where = {}) => request<ExtrasList>(`/api/agent-extras${query(where)}`),
  addHook: (body: NewHook, host?: string) => request<ExtraChange>(`/api/agent-hooks${query({ host })}`, send('POST', body)),
  editHook: (id: string, body: HookEdit, host?: string) => request<ExtraChange>(`${hook(id)}${query({ host })}`, send('PUT', body)),
  removeHook: (id: string, host?: string) => request<ExtraChange>(`${hook(id)}${query({ host })}`, { method: 'DELETE' }),
  catalog: (agent: SkillAgentId, search: string, host?: string) =>
    request<PluginCatalog>(`/api/agent-plugins/catalog${query({ agent, search, host })}`),
  addPlugin: (body: NewPlugin, host?: string) => request<ExtraChange>(`/api/agent-plugins${query({ host })}`, send('POST', body)),
  switchPlugin: (id: string, on: boolean, host?: string) => request<ExtraChange>(`${plugin(id)}${query({ host })}`, send('PUT', { on })),
  removePlugin: (id: string, host?: string) => request<ExtraChange>(`${plugin(id)}${query({ host })}`, { method: 'DELETE' }),
};
