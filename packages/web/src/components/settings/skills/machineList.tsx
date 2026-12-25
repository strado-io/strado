// What the Skills, MCP, Hooks and Plugins tabs share: a machine's list, loaded,
// kept fresh, and what to say when it can't be read.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Note, SECONDARY } from './SkillBits';
import { errorCode, say, whereKey, type SkillWhere } from './skillUi';

type Loaded<L> = { key: string; list: L } | { key: string; error: unknown };

/** `loaded` is null until this machine's answer is here. `reload` keeps the old list up meanwhile, and if it fails. */
export function useMachineList<L>(read: (where: SkillWhere) => Promise<L>, { host, worktree }: SkillWhere) {
  const key = whereKey({ host, worktree });
  const [loaded, setLoaded] = useState<Loaded<L> | null>(null);
  // Only the last load counts, whatever order the answers come in.
  const loads = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const n = ++loads.current;
    if (!quiet) setLoaded(null);
    let next: Loaded<L>;
    try { next = { key, list: await read({ host, worktree }) }; } catch (error) { next = { key, error }; }
    if (n === loads.current) setLoaded((was) => (quiet && was && 'error' in next ? was : next));
  }, [read, host, worktree, key]);
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(() => latest.current(true), []);
  useEffect(() => { void load(); return () => { loads.current++; }; }, [load]);
  return { loaded: loaded?.key === key ? loaded : null, setLoaded, load, reload };
}

export function ListFailed({ host, what, error, onRetry }: { host: string; what: string; error: unknown; onRetry: () => void }) {
  const offline = errorCode(error) === 'CLOUD_UNREACHABLE';
  // An older Strado on the other machine has never heard of this list.
  const old = host !== 'local' && /\bnot found\b/i.test((error as Error | null)?.message ?? '');
  return (
    <Note tone={offline || old ? 'warn' : 'bad'} alert>
      <p>{offline ? `This machine is offline. Its ${what} show up here when it’s back.` : old ? `Update Strado on this machine to see its ${what}.` : `Couldn’t load the ${what}. ${say(error)}`}</p>
      <button type="button" onClick={onRetry} className={`${SECONDARY} mt-2`}>Retry</button>
    </Note>
  );
}
