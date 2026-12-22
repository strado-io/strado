// Settings → Skills → MCP. The types are the server's own
// (services/mcpServers/types.ts), mirrored: this package never imports the server.
import { request } from './api';

export type McpAgentId = 'claude' | 'codex' | 'opencode' | 'pi';

/** Only `yours` can be changed here. */
export type McpSource = 'yours' | 'project' | 'plugin' | 'strado';

/** Text to show. `hidden`: part of it was a secret and is masked; send it back as `keep`, never as text. */
export type McpText = { text: string; hidden?: true };
/** An environment variable or header. The value never leaves the server; `from` names the variable it is read from, if it is. */
export type McpSecret = { name: string; from?: string };

export type McpSettings =
  | { kind: 'local'; command: McpText; args: McpText[]; env: McpSecret[]; cwd?: McpText }
  | { kind: 'remote'; transport: 'http' | 'sse' | 'ws'; url: McpText; headers: McpSecret[] };

export type McpAgentUse = {
  id: McpAgentId;
  /** `unknown`: this agent's file can't be read (see McpAgent.problem). */
  state: 'on' | 'off' | 'absent' | 'unknown';
  /** Not the same settings as the first agent that has it. */
  different?: true;
  /** Why the switch can't be used. Absent: it can. */
  fixed?: string;
  /** Something to know about it in this agent. */
  note?: string;
  settings?: McpSettings;
  /** Other settings it has in this agent, by name ("timeout"). They are kept, and not copied to other agents. */
  extras?: string[];
  /** Goes back with an edit, which is refused if the entry changed since. */
  rev?: string;
};

export type McpServer = {
  id: string;
  name: string;
  source: McpSource;
  /** The plugin's or project's name. */
  from?: string;
  /** All four agents, always in the same order. */
  agents: McpAgentUse[];
  /** Why it can't be changed here, in plain words. */
  locked?: string;
};

/** `file`: where its personal servers are, for the person to find. `problem`: why that file can't be used. */
export type McpAgent = { id: McpAgentId; label: string; installed: boolean; file: string; problem?: string };
/** `problems`: project or plugin files that could not be read. */
export type McpList = { agents: McpAgent[]; servers: McpServer[]; problems: string[] };

/** New text, where `${VAR}` reads an environment variable, or an existing value by where it is: 'command', 'url', 'cwd', an argument's index, a variable's or header's name. */
export type McpGiven = { text: string } | { keep: string };
export type McpNamed = { name: string; value: McpGiven };
export type McpGivenSettings =
  | { kind: 'local'; command: McpGiven; args: McpGiven[]; env: McpNamed[]; cwd?: McpGiven }
  | { kind: 'remote'; transport: 'http' | 'sse' | 'ws'; url: McpGiven; headers: McpNamed[] };

export type NewMcpServer = { name: string; settings: McpGivenSettings; agents: McpAgentId[] };
/** `from`: the agent whose copy was opened, and whose values `keep` means. */
export type McpEdit = { from: McpAgentId; settings: McpGivenSettings; agents: { id: McpAgentId; rev: string }[] };

/** Each agent has its own file, so each one can fail by itself. */
export type McpResult = { agent: McpAgentId; ok: boolean; error?: string; note?: string };
export type McpChange = { results: McpResult[] };

export type McpWhere = { host?: string; worktree?: string };
const query = (o: Record<string, string | undefined>): string => {
  const parts = Object.entries(o).filter(([k, v]) => v && !(k === 'host' && v === 'local')).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};
const one = (name: string) => `/api/agent-mcp/${encodeURIComponent(name)}`;
const send = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

/** Changes are to the person's own servers, so they take a machine and no project. */
export const mcpApi = {
  list: ({ host, worktree }: McpWhere = {}) => request<McpList>(`/api/agent-mcp${query({ worktree, host })}`),
  create: (body: NewMcpServer, host?: string) => request<McpChange>(`/api/agent-mcp${query({ host })}`, send('POST', body)),
  edit: (name: string, body: McpEdit, host?: string) => request<McpChange>(`${one(name)}${query({ host })}`, send('PUT', body)),
  /** Off keeps its settings. On, where the agent doesn't have it, copies them from `from`. */
  use: (name: string, agent: McpAgentId, on: boolean, from?: McpAgentId, host?: string) =>
    request<McpChange>(`${one(name)}/agents/${agent}${query({ host })}`, send('PUT', { on, from })),
  remove: (name: string, agents: McpAgentId[], host?: string) => request<McpChange>(`${one(name)}${query({ agents: agents.join(','), host })}`, { method: 'DELETE' }),
};
