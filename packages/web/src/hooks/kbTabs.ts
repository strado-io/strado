import { pathSetStore, saveStored, tabIdsStore } from '../lib/stored';

// Which worktrees have a Knowledge Base tab open. Like the Files tab, this is
// a client-only tab with no server session, so localStorage is the single
// source of truth — persisted so tabs survive a panel reopen or reload.
const KEY = 'strado:kb-tabs';
const IDS_KEY = 'strado:kb-tab-ids';

export const { read: readKbTabs, remember: rememberKbTab } = pathSetStore(KEY);

/** Extra Knowledge Base tab ids; id 1 remains represented by `readKbTabs`. */
export const { read: readKbTabIds, remember: rememberKbTabIds } = tabIdsStore(IDS_KEY);

/** Storage namespace for one independently stateful document tab. */
export function kbInstancePath(path: string, id: string): string {
  return id === '1' ? path : `${path}\0kb:${id}`;
}

export function readKbSelection(path: string, id: string): string | null {
  return localStorage.getItem(`strado:kb-selected:${kbInstancePath(path, id)}`);
}

export function rememberKbSelection(path: string, id: string, selected: string | null): void {
  const key = `strado:kb-selected:${kbInstancePath(path, id)}`;
  if (selected) saveStored(key, selected);
  else localStorage.removeItem(key);
}

export function forgetKbTabState(path: string, id: string): void {
  const instance = kbInstancePath(path, id);
  localStorage.removeItem(`strado:kb-selected:${instance}`);
  localStorage.removeItem(`strado:kb-collapsed:${instance}`);
}
