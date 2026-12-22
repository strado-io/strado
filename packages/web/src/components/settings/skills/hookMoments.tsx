// The moments of a chat a hook can run at, and ready-made hooks for them.
import type { HookMoment, HookTools, SkillAgentId } from '../../../apiSkills';

export const MOMENTS: { id: HookMoment; label: string; icon: string }[] = [
  { id: 'start', label: 'When a chat starts', icon: 'M8 5v14l11-7z' },
  { id: 'message', label: 'When you send a message', icon: 'M21 11.5a8.4 8.4 0 0 1-12 7.6L3 21l1.9-6A8.4 8.4 0 1 1 21 11.5z' },
  { id: 'before-tool', label: 'Before each action', icon: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z' },
  { id: 'permission', label: 'When it asks for your permission', icon: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z' },
  { id: 'after-tool', label: 'After each action', icon: 'M14 3H6v18h12V7zM14 3v4h4M9 14l2 2 4-4' },
  { id: 'finish', label: 'When it finishes', icon: 'M20 6 9 17l-5-5' },
  { id: 'end', label: 'When a chat ends', icon: 'M6 6h12v12H6z' },
];
export function MomentIcon({ id, className = '' }: { id: HookMoment | 'other'; className?: string }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}><path d={MOMENTS.find((m) => m.id === id)?.icon ?? 'M5 12h.01M12 12h.01M19 12h.01'} /></svg>;
}

export const TOOLS: { id: HookTools; label: string }[] = [
  { id: 'any', label: 'Every action' }, { id: 'edit', label: 'Only file changes' }, { id: 'shell', label: 'Only commands' },
];
export const usesTools = (m: HookMoment | undefined) => m === 'before-tool' || m === 'after-tool' || m === 'permission';

const notify = (text: string) => `if command -v osascript >/dev/null; then osascript -e 'display notification "${text}" with title "Strado"'; else notify-send Strado '${text}'; fi`;
const sound = (mac: string, linux: string) => `if command -v afplay >/dev/null; then afplay /System/Library/Sounds/${mac}.aiff; else paplay /usr/share/sounds/freedesktop/stereo/${linux}.oga; fi`;
/** `agents`: the only ones it makes sense in. */
export type Recipe = { id: string; title: string; about: string; at: HookMoment[]; command: string; tools?: HookTools; agents?: SkillAgentId[] };
export const RECIPES: Recipe[] = [
  { id: 'sound-done', title: 'Play a sound', about: 'So you know it’s done', at: ['finish'], command: sound('Glass', 'complete') },
  { id: 'notify-done', title: 'Show a notification', about: '“Your agent has finished”', at: ['finish'], command: notify('Your agent has finished') },
  { id: 'sound-ask', title: 'Play a sound', about: 'So you know it’s waiting for you', at: ['permission'], command: sound('Ping', 'message') },
  { id: 'notify-ask', title: 'Show a notification', about: '“Your agent needs your permission”', at: ['permission'], command: notify('Your agent needs your permission') },
  { id: 'format', title: 'Tidy the code', about: 'Formats changed files with Prettier, if the project has it', at: ['finish'], command: "git diff --name-only --diff-filter=d -z | xargs -0 npx --no-install prettier --write --ignore-unknown >/dev/null 2>&1 || true" },
  { id: 'no-rm', title: 'Stop “rm -rf” commands', about: 'Catches the usual ways of writing it, not every one', at: ['before-tool'], tools: 'shell', command: "if grep -qE 'rm +(-[a-zA-Z]* +)*-[a-zA-Z]*[rR]'; then echo 'Deleting whole folders is blocked by a hook.' >&2; exit 2; fi" },
  { id: 'recent', title: 'Tell it what changed lately', about: 'Shows it the last 10 commits', at: ['start'], command: 'git log --oneline -10 2>/dev/null || true', agents: ['claude', 'codex'] },
];
