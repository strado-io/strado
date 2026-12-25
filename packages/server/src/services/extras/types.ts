// Settings → Skills: the hooks and plugins of every agent, to look at. The web
// package imports these types (src/apiSkills.ts).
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
