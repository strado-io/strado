// The moments offered when adding a hook, and what each agent calls them and
// its tools. Each was seen to run: Claude Code 2.1.356, Codex 0.179.0,
// OpenCode 2.4.3 and 1.19.4, Pi 1.9.1 and 1.1.0.
import type { SkillAgentId } from '../skills/types.js';
import type { HookMoment, HookTools } from './types.js';

/** Claude Code's names, which Codex shares. Strado's plugin for the other two gives them as well. */
export const EVENT: Record<HookMoment, string> = {
  start: 'SessionStart', message: 'UserPromptSubmit', 'before-tool': 'PreToolUse', permission: 'PermissionRequest',
  'after-tool': 'PostToolUse', finish: 'Stop', end: 'SessionEnd',
};
/** OpenCode's sessions never end: they wait to be picked up again. Pi asks for no permission. */
export const MOMENTS: Record<HookMoment, SkillAgentId[]> = {
  start: ['claude', 'codex', 'opencode', 'pi'], message: ['claude', 'codex', 'opencode', 'pi'], 'before-tool': ['claude', 'codex', 'opencode', 'pi'],
  permission: ['claude', 'codex', 'opencode'], 'after-tool': ['claude', 'codex', 'opencode', 'pi'], finish: ['claude', 'codex', 'opencode', 'pi'],
  end: ['claude', 'codex', 'pi'],
};
const TOOL_MOMENTS = new Set<HookMoment>(['before-tool', 'permission', 'after-tool']);

type Kind = Exclude<HookTools, 'any'>;
/** Codex changes files with apply_patch alone, and lets a matcher call it Edit or Write. */
const MATCHER: Partial<Record<SkillAgentId, Record<Kind, string>>> = {
  claude: { edit: 'Edit|Write|NotebookEdit', shell: 'Bash' },
  codex: { edit: 'apply_patch', shell: 'Bash' },
};
/** What else a person may have written for the same tools. */
const SAME: Partial<Record<SkillAgentId, Record<Kind, string[]>>> = {
  claude: { edit: ['Edit|Write', 'Edit|MultiEdit|Write', 'Edit|MultiEdit|NotebookEdit|Write'], shell: [] },
  codex: { edit: ['Edit|Write', 'Edit|Write|apply_patch', 'Edit', 'Write'], shell: [] },
};
const sorted = (matcher: string) => matcher.split('|').sort().join('|');

export const momentOf = (event: string): HookMoment | undefined =>
  event === 'notify' ? 'finish' : (Object.keys(EVENT) as HookMoment[]).find((m) => EVENT[m] === event);

/** `tools` where a moment is about a tool; nothing where it isn't. */
export const forMoment = (moment: HookMoment, tools: HookTools | undefined): HookTools | undefined => (TOOL_MOMENTS.has(moment) ? tools ?? 'any' : undefined);

export const matcherFor = (agent: SkillAgentId, tools: HookTools | undefined): string | undefined => (tools && tools !== 'any' ? MATCHER[agent]?.[tools] : undefined);

export function toolsOf(agent: SkillAgentId, moment: HookMoment, matcher: string | undefined): HookTools | undefined {
  if (!TOOL_MOMENTS.has(moment)) return undefined;
  if (!matcher || matcher === '*') return 'any';
  return (['edit', 'shell'] as const).find((k) => [MATCHER[agent]?.[k], ...(SAME[agent]?.[k] ?? [])].some((m) => m && sorted(m) === sorted(matcher)));
}
