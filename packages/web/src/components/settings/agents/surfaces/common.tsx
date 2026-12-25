import { useEffect, useState } from 'react';
import type { SurfaceValue } from '../../../../api';

/** A surface's value as an object; a hand-edited file can hold anything. */
export const asObject = <T extends object>(value: unknown): T =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as T;

// A surface with `source === 'inherited'` has no value of its own at this
// scope — what's in effect is whatever the parent (global) scope set. It is
// READ-ONLY until the user clicks "Change it here" (see `useOverride` below),
// and editing then starts from EMPTY: pre-filled, one keystroke plus Save
// would copy personal global settings into the project's checked-in file.
export function effectiveValue(surface: SurfaceValue, overridden: boolean): unknown {
  if (surface.source !== 'inherited') return surface.value;
  return overridden ? undefined : surface.inheritedValue;
}

// Tracks whether the user has clicked "Change it here" on an inherited
// surface — `false` (locked, read-only) until they do. Resets whenever the
// surface identity or source changes underneath it (switching tabs/scope, a
// fresh load, or a save that turned this surface's own `source` into 'set')
// so a stale override flag from a different surface, or from before the
// override was actually saved, can never leak forward.
export function useOverride(surface: SurfaceValue): [boolean, () => void] {
  const [overridden, setOverridden] = useState(false);
  useEffect(() => {
    setOverridden(false);
  }, [surface.id, surface.source]);
  return [overridden, () => setOverridden(true)];
}

// True while an inherited surface must be shown read-only — i.e. it has no
// value of its own at this scope AND the user hasn't clicked "Change it here"
// yet. Combine with `surface.readOnly` (a surface that's read-only for a
// different reason, e.g. `mcp-approved`) at each call site — this function
// only knows about the inheritance lock, not every reason a surface might be
// uneditable.
export function isLocked(surface: SurfaceValue, overridden: boolean): boolean {
  return surface.source === 'inherited' && !overridden;
}

// Depending on state, either a "Reset" (drop the local override, reverting to
// whatever's inherited) or where the value comes from with "Change it here"
// (start a local override, empty).
//
// Reset is only for `source === 'set'`, which has something to reset. It
// stages/commits `undefined` (letting the write path's `jsonDriver.remove`
// delete the key), not `surface.inheritedValue`, which would set a copy.
export function InheritedBadge({
  surface,
  overridden,
  onReset,
  onOverride,
}: {
  surface: SurfaceValue;
  overridden?: boolean;
  onReset?: () => void;
  onOverride?: () => void;
}) {
  if (surface.source === 'set') {
    if (!onReset || surface.readOnly) return null;
    return (
      <button type="button" onClick={onReset} title="Go back to the default" className="w-fit shrink-0 rounded text-xs text-zinc-500 underline-offset-2 hover:text-zinc-200 hover:underline">
        Reset
      </button>
    );
  }
  if (surface.source === 'inherited' && !overridden) {
    return (
      <span className="flex items-center gap-2 text-xs text-zinc-500">
        <span>From your own settings</span>
        {onOverride && !surface.readOnly && (
          <button type="button" onClick={onOverride} className="text-sky-400 hover:underline">
            Change it here
          </button>
        )}
      </span>
    );
  }
  return null;
}

// A JSON object surface (mcp-list, plugin-list, kv, ...) whose last entry was
// just removed must write `undefined` — so the write path's
// `jsonDriver.remove` deletes the key entirely — rather than `{}`, which
// leaves an explicitly-empty object sitting at this scope forever (and, for
// an inherited surface, would have silently materialized a "no servers"
// override no one asked for).
export function emptyToUndefined<T extends object>(value: T): T | undefined {
  return Object.keys(value).length === 0 ? undefined : value;
}
