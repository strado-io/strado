// What the Skills tab's views share: words for sources, agents and errors,
// text typed but not saved, and Escape inside Settings.
import { useEffect, useRef, type RefObject } from 'react';
import type { Skill, SkillAgent, SkillSource } from '../../../apiSkills';

export type SkillWhere = { host: string; worktree?: string };
export const whereKey = (w: SkillWhere) => `${w.host}\n${w.worktree ?? ''}`;
export const draftKey = (w: SkillWhere, id: string) => `${whereKey(w)}\n${id}`;

export const SOURCES: { id: SkillSource; label: string }[] = [
  { id: 'personal', label: 'Yours' },
  { id: 'project', label: 'Project' },
  { id: 'plugin', label: 'Plugin' },
  { id: 'builtin', label: 'Built in' },
  { id: 'synced', label: 'Synced' },
];
export const isOwn = (s: Skill) => s.source === 'personal' || s.source === 'project';
export function sourceText(s: Skill): string {
  const label = SOURCES.find((x) => x.id === s.source)?.label ?? s.source;
  return s.from ? `${label}: ${s.from}` : label;
}

/** The installed agents that have it. */
export const agentsWith = (s: Skill, agents: SkillAgent[]): SkillAgent[] =>
  agents.filter((a) => a.installed && s.agents.some((u) => u.id === a.id && u.on));
export const andList = (names: string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** /Users/me/.claude/settings.json → ~/.claude/settings.json */
export const shortPath = (p: string) => p.replace(/^(?:\/(?:Users|home)\/[^/]+|\/root)(?=\/|$)/, '~');

export const errorCode = (err: unknown): string | undefined => (err as { code?: string } | null)?.code;
/** An error in words for the person: the server's own when it answered, never a URL or "Failed to fetch". */
export function say(err: unknown): string {
  const code = errorCode(err);
  if (code === 'CLOUD_UNREACHABLE') return 'This machine is offline. Try again when it’s back.';
  if (code === 'TIMEOUT') return 'It took too long to answer. Try again.';
  return (code && (err as Error).message) || 'Strado isn’t answering. Try again.';
}

// Settings can close at any time (×, a click outside), so unsaved text is kept
// here until it is saved or discarded; it is gone when the window reloads.
export type SkillDraft = { text: string; rev: string };
export type NewSkillDraft = { name: string; description: string; instructions: string; agents: string[] | null; project: boolean };
export const skillDrafts = new Map<string, SkillDraft>();
export const newSkillDraft: { current: NewSkillDraft | null } = { current: null };
export function clearSkillDrafts(): void {
  skillDrafts.clear();
  newSkillDraft.current = null;
}

/**
 * Escape while a view is open inside Settings. SettingsPage closes on any
 * Escape that reaches the window, even with focus on nothing (a button that
 * just went away), so this takes it first. Keys pressed outside the Settings
 * dialog (the command box over it) are left alone.
 */
export function useSkillEscape(root: RefObject<HTMLElement>, onEscape: () => void): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !root.current) return;
      const inside = root.current.closest('[role="dialog"]') ?? root.current;
      const t = e.target;
      if (t instanceof Element && t !== document.body && !inside.contains(t)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!e.isComposing) latest.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root]);
}
