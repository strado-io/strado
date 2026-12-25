// Settings → Skills → MCP. The types are the server's own, imported as types
// only: this package never imports the server's running code.
import type { McpAgentId, McpChange, McpEdit, McpList, NewMcpServer } from '../../server/src/services/mcpServers/types.js';
import { request } from './api';

export type * from '../../server/src/services/mcpServers/types.js';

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
