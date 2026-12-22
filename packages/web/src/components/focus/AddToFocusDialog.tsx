// "Add to focus…" from a worktree card: the Focuses, with a filter, and a new one.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Focus } from '../../api';
import { useRendererOverlay } from '../../contexts/RendererOverlay';

export function AddToFocusDialog({ what, focuses, onPick, onNew, onClose }: {
  /** What is being added: a worktree's name, or "3 worktrees". */
  what: string;
  focuses: Focus[];
  onPick: (f: Focus) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  useRendererOverlay(true);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const q = query.trim().toLowerCase();
  const shown = [...focuses].sort((a, b) => (a.lastActiveAt < b.lastActiveAt ? 1 : -1)).filter((f) => !q || f.name.toLowerCase().includes(q));
  const row = 'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100';
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[18vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label={`Add ${what} to a focus`} onMouseDown={(e) => e.stopPropagation()}
        className="flex w-full max-w-sm flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3 shadow-2xl">
        <h2 className="truncate px-1 text-[13px] font-medium text-zinc-100">Add {what} to</h2>
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search focuses" placeholder="Search focuses…"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && q && shown[0]) onPick(shown[0]); }}
          className="w-full rounded-md border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5 text-[13px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none" />
        <div className="flex max-h-72 flex-col overflow-y-auto">
          {shown.map((f) => <button key={f.id} type="button" className={row} onClick={() => onPick(f)}><span className="truncate">{f.name}</span></button>)}
          {shown.length === 0 && <p className="px-2 py-1.5 text-[12px] text-zinc-500">No match</p>}
        </div>
        <button type="button" onClick={onNew} className={`${row} border-t border-zinc-800`}>New focus…</button>
      </div>
    </div>,
    document.body,
  );
}
