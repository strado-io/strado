// Settings → Skills. The types are the server's own (services/skills/types.ts,
// services/extras/types.ts), mirrored: this package never imports the server.
import { request } from './api';

export type SkillAgentId = 'claude' | 'codex' | 'opencode' | 'pi';

/** Where it came from. Only `personal` and `project` skills are the person's own to change. */
export type SkillSource = 'personal' | 'project' | 'plugin' | 'builtin' | 'synced';

export type SkillAgentUse = {
  id: SkillAgentId;
  /** This agent finds the skill. */
  on: boolean;
  /** Why `on` can't be switched here: found through a folder several agents read, a plugin's... Absent: it can. */
  fixed?: string;
  /** What to type to run it ("/name", "$name"). Absent: the agent only picks it up by itself. */
  invoke?: string;
};

export type Skill = {
  /** Opaque; stable while the skill stays where it is. */
  id: string;
  name: string;
  description: string;
  source: SkillSource;
  /** The plugin's or project's name, for those sources. */
  from?: string;
  /** Its real folder. */
  dir: string;
  /** All four agents, always in the same order. */
  agents: SkillAgentUse[];
  /** SKILL.md can be edited and the skill removed. */
  editable: boolean;
  /** Why it is not editable, in plain words. */
  locked?: string;
  /** SKILL.md is missing or can't be read as a skill. */
  problem?: string;
};

export type SkillAgent = { id: SkillAgentId; label: string; installed: boolean };
export type SkillsList = { agents: SkillAgent[]; skills: Skill[] };
/** `rev` goes back with a save, which is refused if the file changed since. */
export type SkillDetail = { skill: Skill; text: string; rev: string; files: string[] };
export type NewSkill = { name: string; description: string; instructions: string; agents: SkillAgentId[]; worktree?: string };

export type AgentHook = {
  id: string;
  agent: SkillAgentId;
  /** The agent's own name for the moment: "PreToolUse". */
  event: string;
  /** That moment in plain words: "Before a tool runs". */
  when: string;
  /** Only for these tools, when limited. */
  matcher?: string;
  /** The command, script or module, with secrets masked. */
  command: string;
  /** Who put it there. */
  owner: 'you' | 'strado' | 'plugin' | 'project';
  /** The plugin's name. */
  from?: string;
  file: string;
  /** Which of the common moments it is, when it is one. */
  moment?: HookMoment;
  /** Which tools it is for, when that is one of ours. */
  tools?: HookTools;
  /** The person's own, so it can be changed and removed here. */
  editable?: true;
  /** Part of `command` is hidden, so it can be copied and removed but not rewritten. */
  masked?: true;
  /** The agent skips it until the person does this ("Type /hooks in Codex to approve it."). */
  waiting?: string;
};

export type AgentPlugin = {
  id: string;
  agent: SkillAgentId;
  name: string;
  description: string;
  version?: string;
  /** The marketplace or package it came from. */
  from?: string;
  enabled: boolean;
  /** What it brings, by count. */
  brings: { skills: number; hooks: number; commands: number; mcp: number };
  canToggle?: true;
  canRemove?: true;
};

/** `problems`: files that could not be read, in plain words. `moments`: which agents can run a hook at each. */
export type ExtrasList = { hooks: AgentHook[]; plugins: AgentPlugin[]; problems: string[]; moments?: Partial<Record<HookMoment, SkillAgentId[]>> };

/** The moments offered when adding a hook, in the order they happen in a session. */
export type HookMoment = 'start' | 'message' | 'before-tool' | 'permission' | 'after-tool' | 'finish' | 'end';
export type HookTools = 'any' | 'edit' | 'shell';
/** `copy`: the id of a hook whose command to use, for one with a hidden part. */
export type NewHook = { moment: HookMoment; tools?: HookTools; agents: SkillAgentId[] } & ({ command: string } | { copy: string });
export type HookEdit = { command: string; tools?: HookTools };
/** Each agent has its own file, so each one can fail by itself. */
export type ExtraResult = { agent: SkillAgentId; ok: boolean; error?: string; note?: string };
export type ExtraChange = { results: ExtraResult[] };

/** One plugin that can be installed. `ref` goes back to install it. */
export type CatalogPlugin = { ref: string; name: string; description: string; from: string; installed?: true };
/** `total`: how many match, when `plugins` is only the first of them. `free`: any package or address can be typed instead, like this example. */
export type PluginCatalog = { plugins: CatalogPlugin[]; total: number; free?: string };
export type NewPlugin = { agent: SkillAgentId; ref: string };

const query = (o: { worktree?: string; host?: string }): string => {
  const parts = [
    ...(o.worktree ? [`worktree=${encodeURIComponent(o.worktree)}`] : []),
    ...(o.host && o.host !== 'local' ? [`host=${encodeURIComponent(o.host)}`] : []),
  ];
  return parts.length ? `?${parts.join('&')}` : '';
};
type Where = { worktree?: string; host?: string };
const one = (id: string) => `/api/agent-skills/${encodeURIComponent(id)}`;

export const skillsApi = {
  list: (where: Where = {}) => request<SkillsList>(`/api/agent-skills${query(where)}`),
  read: (id: string, where: Where = {}) => request<SkillDetail>(`${one(id)}${query(where)}`),
  create: (body: NewSkill, host?: string) =>
    request<{ skill: Skill }>(`/api/agent-skills${query({ host })}`, { method: 'POST', body: JSON.stringify(body) }),
  save: (id: string, body: { text: string; rev: string }, where: Where = {}) =>
    request<SkillDetail>(`${one(id)}${query(where)}`, { method: 'PUT', body: JSON.stringify(body) }),
  /** Turn it on or off for one agent. */
  use: (id: string, agent: SkillAgentId, on: boolean, where: Where = {}) =>
    request<{ skill: Skill }>(`${one(id)}/agents/${agent}${query(where)}`, { method: 'PUT', body: JSON.stringify({ on }) }),
  /** Moves it to a backup folder; `backup` says where. */
  remove: (id: string, where: Where = {}) => request<{ backup: string }>(`${one(id)}${query(where)}`, { method: 'DELETE' }),
};
const send = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
const hook = (id: string) => `/api/agent-hooks/${encodeURIComponent(id)}`;
const plugin = (id: string) => `/api/agent-plugins/${encodeURIComponent(id)}`;
export const extrasApi = {
  list: (where: Where = {}) => request<ExtrasList>(`/api/agent-extras${query(where)}`),
  addHook: (body: NewHook, host?: string) => request<ExtraChange>(`/api/agent-hooks${query({ host })}`, send('POST', body)),
  editHook: (id: string, body: HookEdit, host?: string) => request<ExtraChange>(`${hook(id)}${query({ host })}`, send('PUT', body)),
  removeHook: (id: string, host?: string) => request<ExtraChange>(`${hook(id)}${query({ host })}`, { method: 'DELETE' }),
  catalog: (agent: SkillAgentId, search: string, host?: string) =>
    request<PluginCatalog>(`/api/agent-plugins/catalog?agent=${agent}&search=${encodeURIComponent(search)}${query({ host }).replace('?', '&')}`),
  addPlugin: (body: NewPlugin, host?: string) => request<ExtraChange>(`/api/agent-plugins${query({ host })}`, send('POST', body)),
  switchPlugin: (id: string, on: boolean, host?: string) => request<ExtraChange>(`${plugin(id)}${query({ host })}`, send('PUT', { on })),
  removePlugin: (id: string, host?: string) => request<ExtraChange>(`${plugin(id)}${query({ host })}`, { method: 'DELETE' }),
};
