// The moments a hook can run at, in the order they happen in a session, in
// words for someone who has never seen a hook. Claude Code's list is from its
// hooks reference (2.1.355), Codex's from its own (0.179); the names they share
// mean the same thing. `notify` is Codex's older config.toml setting.
const WHEN: Record<string, string> = {
  SessionStart: 'When a session starts',
  Setup: 'When Claude Code is started for setup',
  InstructionsLoaded: 'When instructions are loaded',
  UserPromptSubmit: 'When you send a message',
  UserPromptExpansion: 'When a slash command turns into a message',
  PreModelRequest: 'Before the agent asks its model',
  PostModelRequest: 'After the model answers',
  PreToolUse: 'Before a tool runs',
  PermissionRequest: 'When the agent asks for permission',
  PermissionDenied: 'When a tool is refused',
  PostToolUse: 'After a tool runs',
  PostToolUseFailure: 'When a tool fails',
  PostToolBatch: 'After a group of tools runs',
  PreSkillShellCommand: 'Before a skill runs a command',
  Notification: 'When the agent sends a notification',
  MessageDisplay: 'While a reply is shown',
  Elicitation: 'When an MCP server asks you something',
  ElicitationResult: 'After you answer an MCP server',
  SubagentStart: 'When a helper agent starts',
  SubagentStop: 'When a helper agent finishes',
  TaskCreated: 'When a task is created',
  TaskCompleted: 'When a task is completed',
  TeammateIdle: 'When a teammate agent is about to rest',
  PreCompact: 'Before a long chat is summarized',
  PostCompact: 'After a long chat is summarized',
  PreModelSwitch: 'Before the model changes',
  PostModelSwitch: 'After the model changes',
  ConfigChange: 'When a settings file changes',
  CwdChanged: 'When the working folder changes',
  DirectoryAdded: 'When a folder is added',
  FileChanged: 'When a watched file changes',
  WorktreeCreate: 'When a worktree is created',
  WorktreeRemove: 'When a worktree is removed',
  Stop: 'When the agent finishes',
  notify: 'When the agent finishes',
  StopFailure: 'When the agent stops on an error',
  Interrupt: 'When you interrupt the agent',
  SessionEnd: 'When a session ends',
};
const ORDER = Object.keys(WHEN);

/** An event newer than this list still reads as words: "BuildDone" → `On "build done"`. */
export const whenText = (event: string): string =>
  Object.hasOwn(WHEN, event) ? WHEN[event]! : `On "${event.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()}"`;

export const eventRank = (event: string): number => {
  const i = ORDER.indexOf(event);
  return i < 0 ? ORDER.length : i;
};
