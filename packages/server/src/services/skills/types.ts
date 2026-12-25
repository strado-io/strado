// Settings → Skills: every skill on this machine, once, with the agents that
// load it. The web package imports these types (src/apiSkills.ts).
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
