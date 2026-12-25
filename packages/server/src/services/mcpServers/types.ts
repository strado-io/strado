// Settings → Skills → MCP: one list of the MCP servers of every agent. The web
// package uses these types too (src/apiMcp.ts), so no imports here.
//
// Where each agent keeps them. Checked against Claude Code 2.1.355, Codex
// 0.179.0, OpenCode 2.4.3 and Pi 1.1.0: their own `mcp add`/`mcp list` in a
// temp home, the installed docs or source, and code.claude.com/docs.
//
//            | Claude Code              | Codex                     | OpenCode                       | Pi
// personal   | ~/.claude.json           | ~/.codex/config.toml      | ~/.config/opencode/            | ~/.pi/agent/mcp.json
//            |  mcpServers              |  [mcp_servers.<name>]     |  opencode.json, then .jsonc    |  mcpServers
//            |                          |                           |  mcp.<name> (1.x, still read)  |
//            |                          |                           |  or mcp.servers.<name> (2.x)   |
// project    | .mcp.json; also          | .codex/config.toml, only  | opencode.json(c) and           | .pi/mcp.json, only in a
//            | projects.<dir>.mcpServers| in a trusted project      | .opencode/opencode.json(c)     | trusted project
// local      | command, args, env       | + cwd, env_vars           | command: [cmd, ...args],       | command, args, env, cwd
//            |                          |                           | environment, cwd               |
// remote     | type http/sse/ws, url,   | url, http_headers,        | type remote, url, headers      | url, headers (no sse)
//            | headers                  | env_http_headers,         |                                |
//            |                          | bearer_token_env_var      |                                |
// ${VAR}     | ${VAR}, ${VAR:-default}  | none: env_vars, and the   | {env:VAR}, {file:path},        | $VAR, ${VAR}, !command,
//            | in every field           | header fields above       | anywhere in the file           | in env and headers only
// off        | deniedMcpServers in      | enabled = false           | 1.x enabled: false             | enabled: false
//            | ~/.claude/settings.json  |                           | 2.x disabled: true             |
// login      | per agent, each with its own sign-in and its own stored tokens (`<agent> mcp login`, OpenCode: `mcp auth`)
// plugins    | plugin's .mcp.json or    | plugin's .mcp.json, under | code: can't be listed          | extensions are code:
//            | plugin.json mcpServers   | ~/.codex/plugins/cache    |                                | can't be listed
//
// Claude's own /mcp switch is per project (projects.<dir>.disabledMcpServers);
// deniedMcpServers is the only one that covers every project, and it goes by
// name. Not covered: claude.ai connectors (they are on the account, not in a
// file), managed settings, and homes moved with CODEX_HOME and the like.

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
