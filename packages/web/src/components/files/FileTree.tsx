// A worktree's folders, loaded one level at a time as they open. A WAI-ARIA
// tree: one tab stop, arrows to move, Right/Left to open/close or step in/out,
// Enter to open a file. Changed paths carry their git letter; "Changed only"
// hides everything else. With `onCreate` (this machine's worktrees), folders
// offer "New file": a name box in that folder (Enter creates, Escape cancels;
// "a/b.ts" also makes the folder a).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { FileChange, FileTreeEntry, FileTreePage } from '../../types';
import { createError, filesError } from './errors';

type Folder = { entries: FileTreeEntry[]; truncated: boolean } | 'loading' | { error: string };

const CHANGE: Record<FileChange, { text: string; tone: string; word: string }> = {
  M: { text: 'M', tone: 'text-amber-300', word: 'modified' },
  A: { text: 'A', tone: 'text-emerald-400', word: 'added' },
  D: { text: 'D', tone: 'text-red-400', word: 'deleted' },
  R: { text: 'R', tone: 'text-sky-400', word: 'renamed' },
  '?': { text: 'U', tone: 'text-emerald-400', word: 'untracked' },
};

const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
/** "a/b/c.ts" → ["a", "a/b"]. */
const ancestors = (p: string) => p.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

type Row = { entry: FileTreeEntry; level: number };
type Draft = { dir: string; value: string; error: string | null; busy: boolean; nonce: number };

/** A typed name is a relative path below its folder: no '..', '.', '.git', empty parts or a trailing '/'. */
const nameOk = (name: string) =>
  !name.includes('\\') && !name.includes('\0') && name.split('/').every((s) => s !== '' && s !== '.' && s !== '..' && s !== '.git');

export function FileTree({ load, changedOnly, selected, reveal, reloadKey = 0, onSelect, onPin, onCreate, newFile }: {
  /** One folder's entries ('' = root). A new function (e.g. ignored toggled) reloads the tree. */
  load: (dir: string) => Promise<FileTreePage>;
  changedOnly: boolean;
  selected: string | null;
  /** Open every folder above this path and focus it (a file opened from
   *  elsewhere); a new nonce does it again, even for the same path. */
  reveal?: { path: string; nonce: number } | null;
  /** A new value re-lists every open folder (Refresh), keeping them open. */
  reloadKey?: number;
  onSelect: (path: string) => void;
  /** Double-click: keep the file's tab (not the preview one). */
  onPin?: (path: string) => void;
  /** Make a new file at this path (relative to the root); rejects with the
   *  server's error. Left out, the tree is read-only (no New file). */
  onCreate?: (path: string) => Promise<void>;
  /** Open the new-file name box in `dir` ('' = root); a new nonce opens it again. */
  newFile?: { dir: string; nonce: number } | null;
}) {
  const [folders, setFolders] = useState<Map<string, Folder>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['']));
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const [focus, setFocus] = useState<string | null>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const requested = useRef(new Set<string>());

  /** List a folder again, keeping its old rows up until the new ones land. */
  const relist = useCallback((dir: string) => {
    requested.current.add(dir);
    Promise.resolve().then(() => load(dir))
      .then((page) => setFolders((m) => new Map(m).set(dir, { entries: page.entries, truncated: page.truncated })))
      .catch((err: unknown) => {
        requested.current.delete(dir);
        setFolders((m) => new Map(m).set(dir, { error: filesError(err, 'folder') }));
      });
  }, [load]);

  const fetchFolder = useCallback((dir: string) => {
    if (requested.current.has(dir)) return;
    requested.current.add(dir);
    setFolders((m) => new Map(m).set(dir, 'loading'));
    Promise.resolve().then(() => load(dir))
      .then((page) => setFolders((m) => new Map(m).set(dir, { entries: page.entries, truncated: page.truncated })))
      .catch((err: unknown) => {
        requested.current.delete(dir);
        setFolders((m) => new Map(m).set(dir, { error: filesError(err, 'folder') }));
      });
  }, [load]);

  // A new loader (ignored files toggled, another worktree) or a Refresh starts
  // over, keeping what is open. A Refresh keeps the old rows up until the new ones land.
  const lastLoad = useRef(load);
  useEffect(() => {
    requested.current = new Set();
    if (lastLoad.current !== load) { lastLoad.current = load; setFolders(new Map()); return; }
    for (const dir of expandedRef.current) relist(dir);
  }, [load, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { for (const dir of expanded) if (!folders.has(dir)) fetchFolder(dir); }, [expanded, folders, fetchFolder]);

  const revealPath = reveal?.path;
  const revealNonce = reveal?.nonce;
  useEffect(() => {
    if (!revealPath) return;
    setExpanded((s) => {
      const add = ancestors(revealPath).filter((d) => !s.has(d));
      return add.length ? new Set([...s, ...add]) : s;
    });
    setFocus(revealPath);
  }, [revealPath, revealNonce]);

  // The new-file name box: one at a time, in one folder (opened, with the folders above it).
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftSeq = useRef(0);
  const openFolders = (paths: string[]) => setExpanded((s) => {
    const add = paths.filter((d) => !s.has(d));
    return add.length ? new Set([...s, ...add]) : s;
  });
  const startDraft = useCallback((dir: string) => {
    if (!onCreate) return;
    setDraft({ dir, value: '', error: null, busy: false, nonce: ++draftSeq.current });
    if (dir) openFolders([...ancestors(dir), dir]);
  }, [onCreate]); // eslint-disable-line react-hooks/exhaustive-deps
  const newFileDir = newFile?.dir;
  const newFileNonce = newFile?.nonce;
  useEffect(() => {
    if (newFileDir !== undefined) startDraft(newFileDir);
  }, [newFileDir, newFileNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const submitDraft = async () => {
    if (!draft || draft.busy || !onCreate) return;
    const name = draft.value.trim();
    if (!name) return;
    if (!nameOk(name)) { setDraft({ ...draft, error: 'That name isn’t allowed here.' }); return; }
    const full = draft.dir ? `${draft.dir}/${name}` : name;
    setDraft({ ...draft, busy: true, error: null });
    try {
      await onCreate(full);
    } catch (err) {
      setDraft((d) => (d && d.nonce === draft.nonce ? { ...d, busy: false, error: createError(err, name) } : d));
      return;
    }
    setDraft((d) => (d && d.nonce === draft.nonce ? null : d));
    // The folder it went in is listed again; new folders on the way open (and so load).
    relist(draft.dir);
    for (const a of ancestors(full)) if (a.length > draft.dir.length && folders.has(a)) relist(a);
    openFolders(ancestors(full));
    setFocus(full);
  };
  const draftBox = (level: number) => draft && (
    <div role="none" data-new-file-in={draft.dir} className="mx-1 py-0.5" style={{ paddingLeft: `${(level - 1) * 12 + 6}px` }}>
      <input
        autoFocus
        aria-label="New file name"
        aria-invalid={draft.error ? true : undefined}
        placeholder={draft.dir ? `in ${draft.dir}/` : 'name.ts or folder/name.ts'}
        spellCheck={false}
        value={draft.value}
        disabled={draft.busy}
        onChange={(e) => setDraft({ ...draft, value: e.target.value, error: null })}
        onKeyDown={(e) => {
          // Typing is typing: the tree's keys (space, arrows, Enter) stay out of it.
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); void submitDraft(); }
          else if (e.key === 'Escape') { e.preventDefault(); setDraft(null); }
        }}
        onBlur={() => { if (!draft.value.trim() && !draft.busy) setDraft(null); }}
        className={`h-6 w-full rounded-md border bg-zinc-900/80 px-1.5 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600 ${
          draft.error ? 'border-red-400/60' : 'border-sky-400/50'}`}
      />
      {draft.error && <p role="alert" className="pt-0.5 text-[11px] text-red-300">{draft.error}</p>}
    </div>
  );

  const rows: Row[] = [];
  const walk = (dir: string, level: number) => {
    const f = folders.get(dir);
    if (!f || f === 'loading' || 'error' in f) return;
    for (const entry of f.entries) {
      if (changedOnly && !entry.change) continue;
      rows.push({ entry, level });
      if (entry.kind === 'dir' && expanded.has(entry.path)) walk(entry.path, level + 1);
    }
  };
  walk('', 1);
  const root = folders.get('');
  const focusPath = focus && rows.some((r) => r.entry.path === focus) ? focus : rows[0]?.entry.path ?? null;
  // In its folder, right under the folder's row; at the top when that row isn't shown.
  const draftLevel = draft && draft.dir ? rows.find((r) => r.entry.path === draft.dir)?.level : undefined;
  const draftAtTop = !!draft && (draft.dir === '' || draftLevel === undefined);

  const toggle = (dir: string, open?: boolean) => setExpanded((s) => {
    const n = new Set(s);
    if (open ?? !n.has(dir)) n.add(dir); else n.delete(dir);
    return n;
  });
  const moveTo = (path: string | undefined) => {
    if (!path) return;
    setFocus(path);
    items.current.get(path)?.focus();
  };
  const activate = (entry: FileTreeEntry) => {
    setFocus(entry.path);
    if (entry.kind === 'dir') toggle(entry.path);
    else onSelect(entry.path);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = rows.findIndex((r) => r.entry.path === focusPath);
    if (i < 0) return;
    const { entry } = rows[i]!;
    const open = entry.kind === 'dir' && expanded.has(entry.path);
    let handled = true;
    if (e.key === 'ArrowDown') moveTo(rows[i + 1]?.entry.path);
    else if (e.key === 'ArrowUp') moveTo(rows[i - 1]?.entry.path);
    else if (e.key === 'Home') moveTo(rows[0]?.entry.path);
    else if (e.key === 'End') moveTo(rows[rows.length - 1]?.entry.path);
    else if (e.key === 'ArrowRight') {
      if (entry.kind === 'dir' && !open) toggle(entry.path, true);
      else if (open) moveTo(rows[i + 1]?.level === rows[i]!.level + 1 ? rows[i + 1]!.entry.path : undefined);
    } else if (e.key === 'ArrowLeft') {
      if (open) toggle(entry.path, false);
      else moveTo(parentOf(entry.path) || undefined);
    } else if (e.key === 'Enter' || e.key === ' ') activate(entry);
    else handled = false;
    if (handled) e.preventDefault();
  };

  return (
    <div role="tree" aria-label="Files" onKeyDown={onKeyDown} className="flex min-h-0 flex-col overflow-y-auto py-1 text-[13px]" data-testid="file-tree">
      {root === 'loading' || root === undefined ? (
        <p className="px-3 py-2 text-[11px] text-zinc-500">Loading…</p>
      ) : 'error' in root ? (
        <p role="alert" className="px-3 py-2 text-[11px] text-red-300">{root.error}</p>
      ) : rows.length === 0 && !draft ? (
        <p className="px-3 py-2 text-[11px] text-zinc-500">{changedOnly ? 'No changed files.' : 'This folder is empty.'}</p>
      ) : null}
      {draftAtTop && draftBox(1)}
      {rows.map(({ entry, level }) => {
        const isDir = entry.kind === 'dir';
        const open = isDir && expanded.has(entry.path);
        const sub = isDir && open ? folders.get(entry.path) : undefined;
        const change = entry.change ? CHANGE[entry.change] : null;
        const isSel = entry.path === selected;
        return (
          <div key={entry.path} role="none">
            <div
              ref={(el) => { if (el) items.current.set(entry.path, el); else items.current.delete(entry.path); }}
              role="treeitem"
              aria-level={level}
              aria-expanded={isDir ? open : undefined}
              aria-selected={isSel}
              tabIndex={entry.path === focusPath ? 0 : -1}
              data-path={entry.path}
              data-change={entry.change}
              onClick={() => activate(entry)}
              onDoubleClick={() => { if (!isDir) onPin?.(entry.path); }}
              onFocus={() => setFocus(entry.path)}
              title={change ? `${entry.path} — ${change.word}` : entry.path}
              className={`group mx-1 flex h-6 cursor-pointer items-center gap-1.5 rounded-md pr-2 outline-none focus-visible:ring-1 focus-visible:ring-sky-400/60 ${
                isSel ? 'glass-pill text-zinc-100' : 'text-zinc-300 hover:bg-white/[0.04]'} ${entry.ignored ? 'opacity-50' : ''}`}
              style={{ paddingLeft: `${(level - 1) * 12 + 6}px` }}
            >
              <span aria-hidden className={`w-3 shrink-0 text-center text-[11px] text-zinc-500 transition-transform ${isDir ? (open ? 'rotate-90' : '') : 'invisible'}`}>›</span>
              <span className={`min-w-0 flex-1 truncate ${isDir ? 'text-zinc-200' : ''} ${change && !isDir ? change.tone : ''}`}>{entry.name}</span>
              {change && (
                <span className={`shrink-0 font-mono text-[11px] ${isDir ? 'text-zinc-500' : change.tone}`}>
                  <span aria-hidden>{isDir ? '•' : change.text}</span>
                  <span className="sr-only">{isDir ? 'has changes' : change.word}</span>
                </span>
              )}
              {isDir && onCreate && (
                // Shown on hover; the header's New file is the keyboard way in.
                <button type="button" tabIndex={-1} aria-label={`New file in ${entry.path}`} title="New file"
                  onClick={(e) => { e.stopPropagation(); startDraft(entry.path); }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-500 opacity-0 hover:bg-white/[0.08] hover:text-zinc-100 group-hover:opacity-100">
                  <FilePlusIcon />
                </button>
              )}
            </div>
            {draft && !draftAtTop && draft.dir === entry.path && draftBox(level + 1)}
            {sub === 'loading' && <p className="py-0.5 text-[11px] text-zinc-600" style={{ paddingLeft: `${level * 12 + 24}px` }}>Loading…</p>}
            {sub && sub !== 'loading' && 'error' in sub && <p role="alert" className="py-0.5 text-[11px] text-red-300" style={{ paddingLeft: `${level * 12 + 24}px` }}>{sub.error}</p>}
            {sub && sub !== 'loading' && !('error' in sub) && sub.truncated && (
              <p className="py-0.5 text-[11px] text-zinc-600" style={{ paddingLeft: `${level * 12 + 24}px` }}>Showing the first 2,000 entries.</p>
            )}
          </div>
        );
      })}
      {root && root !== 'loading' && !('error' in root) && root.truncated && <p className="px-3 py-1 text-[11px] text-zinc-600">Showing the first 2,000 entries.</p>}
    </div>
  );
}

// Lucide's file-plus, at 14px.
export function FilePlusIcon() {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M9 15h6" /><path d="M12 18v-6" />
    </svg>
  );
}
