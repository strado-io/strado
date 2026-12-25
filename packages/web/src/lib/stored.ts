import { useEffect, useState } from 'react';

/** Saves to localStorage; when it is full or blocked the change still holds for this session. */
export function saveStored(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* won't survive a reload */ }
}

/** A saved set of worktree paths: which ones have a given tab open. */
export function pathSetStore(key: string) {
  const read = (): Set<string> => {
    try { return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]); } catch { return new Set(); }
  };
  const remember = (path: string, open: boolean): void => {
    const paths = read();
    if (open) paths.add(path);
    else paths.delete(path);
    saveStored(key, JSON.stringify([...paths]));
  };
  return { read, remember };
}

/** Saved extra tab ids per worktree; tab 1 is the path set's. */
export function tabIdsStore(key: string) {
  const extra = (ids: unknown[]) => [...new Set(ids.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id) && id !== '1'))];
  const read = (): Record<string, string[]> => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      return Object.fromEntries(Object.entries(raw).flatMap(([path, ids]) => {
        const clean = Array.isArray(ids) ? extra(ids) : [];
        return clean.length ? [[path, clean]] : [];
      }));
    } catch {
      return {};
    }
  };
  const remember = (path: string, ids: string[]): void => {
    const all = read();
    const clean = extra(ids);
    if (clean.length) all[path] = clean;
    else delete all[path];
    saveStored(key, JSON.stringify(all));
  };
  return { read, remember };
}

/** What `read` returns, live: `event` announces a change in this window, `storage` one in another. */
export function useStored<T>(event: string, read: () => T): T {
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const update = () => setValue(read());
    window.addEventListener(event, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(event, update);
      window.removeEventListener('storage', update);
    };
  }, [event, read]);
  return value;
}
