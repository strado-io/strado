// Settings → Skills: the hooks and plugins of every agent, to look at. The web
// package mirrors these in src/apiSkills.ts.
import type { SkillAgentId } from '../skills/types.js';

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
};

/** `problems`: files that could not be read, in plain words. */
export type ExtrasList = { hooks: AgentHook[]; plugins: AgentPlugin[]; problems: string[] };
