import { saveStored, useStored } from '../lib/stored';

// Custom display names for pty session tabs. Shells keep the legacy
// `path::sessionId` key (saved names survive); agent tabs (claude/codex/
// opencode/pi/antigravity) key by `path::mode::sessionId`. Client-side only (like browser
// tabs): the server tracks sessions by numeric id and doesn't need to know
// what a human calls them. Persisted so names survive panel reopen and
// reload; broadcast so every open view updates live.
const KEY = 'strado:shell-names';
const EVENT = 'strado:shell-names';

export type NamedSessionMode = 'shell' | 'claude' | 'codex' | 'opencode' | 'pi' | 'antigravity';

export function shellNameKey(path: string, id: string): string {
  return `${path}::${id}`;
}

export function sessionNameKey(path: string, mode: NamedSessionMode, id: string): string {
  return mode === 'shell' ? shellNameKey(path, id) : `${path}::${mode}::${id}`;
}

export function readShellNames(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

// Empty/whitespace name clears the entry — the tab falls back to its default
// label ("Shell", "Claude 2", …).
export function renameSession(path: string, mode: NamedSessionMode, id: string, name: string): void {
  const names = readShellNames();
  const key = sessionNameKey(path, mode, id);
  const trimmed = name.trim();
  if (trimmed) names[key] = trimmed;
  else delete names[key];
  saveStored(KEY, JSON.stringify(names));
  window.dispatchEvent(new Event(EVENT));
}

export const useShellNames = (): Record<string, string> => useStored(EVENT, readShellNames);
