import { pathSetStore } from '../lib/stored';

// Which worktrees have a Changes (diff) tab open in the terminal hub. Like
// Files it is client-side only, so this is its source of truth — persisted
// so the tab survives panel reopen.
export const { read: readDiffTabs, remember: rememberDiffTab } = pathSetStore('strado:diff-tabs');
