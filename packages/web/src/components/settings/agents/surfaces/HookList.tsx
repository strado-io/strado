import { effectiveValue, emptyToUndefined, InheritedBadge, isLocked, useOverride } from './common';
import type { SurfaceProps } from './types';

// `services/claudeHooks.ts` installs Strado's own idle/status hook into
// `.claude/settings.local.json` under this marker. Editing it from this
// panel would fight the code that installs it, so it renders read-only with
// a badge instead of controls — regardless of the surface's own `readOnly`.
const STRADO_HOOK_MARKER = 'claude-status-hook.mjs';

// As the person's file has it: only a `command` hook has a command, and nothing
// checked the shape before it got here.
type HookEntry = { type?: string; command?: string; url?: string; server?: string; tool?: string; prompt?: string };
type HookGroup = { matcher?: string; hooks?: HookEntry[] };
type HooksValue = Record<string, HookGroup[]>;

const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

function normalize(value: unknown): HooksValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as HooksValue) : {};
}

/** What the hook runs, as one line. */
function hookText(hook: HookEntry | null): string {
  const type = hook?.type ?? 'command';
  const what = type === 'http' ? hook?.url
    : type === 'mcp_tool' ? [hook?.server, hook?.tool].filter(Boolean).join(' ')
      : type === 'prompt' || type === 'agent' ? hook?.prompt
        : hook?.command;
  if (typeof what !== 'string' || !what) return `${type} hook`;
  return type === 'command' ? what : `${type}: ${what}`;
}

export function HookList({ surface, onChange }: SurfaceProps) {
  const [overridden, activate] = useOverride(surface);
  const locked = isLocked(surface, overridden);
  const readOnly = surface.readOnly || locked;
  const value = normalize(effectiveValue(surface, overridden));
  const events = Object.entries(value);

  function removeHook(event: string, groupIndex: number, hookIndex: number) {
    const groups = [...(value[event] ?? [])];
    const group = groups[groupIndex];
    if (!group) return;
    const hooks = list(group.hooks).filter((_, i) => i !== hookIndex);
    if (hooks.length === 0) {
      groups.splice(groupIndex, 1);
    } else {
      groups[groupIndex] = { ...group, hooks };
    }
    const next: HooksValue = { ...value };
    if (groups.length === 0) {
      delete next[event];
    } else {
      next[event] = groups;
    }
    void onChange(emptyToUndefined(next));
  }

  return (
    <div className="flex flex-col gap-3">
      <InheritedBadge
        surface={surface}
        overridden={overridden}
        onOverride={activate}
        onReset={() => void onChange(undefined)}
      />
      {events.length === 0 && <p className="text-xs text-zinc-500">No hooks configured.</p>}
      {events.map(([event, groups]) => (
        <div key={event} className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-300">{event}</span>
          {list(groups).map((group, gi) => (
            <div key={gi} className="flex flex-col gap-1">
              {group?.matcher && (
                <span className="font-mono text-[11px] text-zinc-500">matcher: {group.matcher}</span>
              )}
              {list(group?.hooks).map((hook, hi) => {
                const text = hookText(hook);
                const managed = text.includes(STRADO_HOOK_MARKER);
                return (
                  <div
                    key={hi}
                    className="flex items-center justify-between gap-2 min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-3 text-xs"
                  >
                    <details className="min-w-0 flex-1">
                      <summary className="cursor-pointer truncate font-mono text-zinc-300" title={text}>
                        {text}
                      </summary>
                      <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-zinc-400">
                        {text}
                      </pre>
                    </details>
                    {managed ? (
                      <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                        managed by Strado
                      </span>
                    ) : (
                      !readOnly && (
                        <button
                          type="button"
                          aria-label={`Remove hook ${text}`}
                          onClick={() => removeHook(event, gi, hi)}
                          className="shrink-0 rounded border border-zinc-700 px-2 py-1 text-zinc-400 hover:border-red-800 hover:text-red-300"
                        >
                          Remove
                        </button>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
