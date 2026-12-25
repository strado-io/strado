import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSkillEscape } from './skillUi';

export const RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500';
export const PRIMARY = `rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 ${RING}`;
export const SECONDARY = `rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900 disabled:opacity-40 ${RING}`;
export const FIELD = 'w-full min-w-0 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-sm text-zinc-200 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none';
export const H3 = 'text-xs font-medium uppercase tracking-wide text-zinc-500';

/** The tint says how serious it is; the words stay in the text color, readable on every theme. */
const TONES = { warn: 'border-amber-500/40 bg-amber-500/10', bad: 'border-red-500/40 bg-red-500/10', plain: 'border-zinc-700 bg-zinc-900' };
export function Note({ tone = 'plain', alert, children }: { tone?: keyof typeof TONES; alert?: boolean; children: ReactNode }) {
  return <div role={alert ? 'alert' : undefined} className={`min-w-0 break-words rounded-md border px-3 py-2 text-xs text-zinc-300 ${TONES[tone]}`}>{children}</div>;
}

export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`flex items-center gap-1 self-start rounded text-xs text-zinc-500 hover:text-zinc-300 ${RING}`}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="m15 18-6-6 6-6" /></svg>{children}
    </button>
  );
}

/** `busy` keeps it focusable: a disabled button drops the keyboard's place. */
export function SkillSwitch({ label, checked, disabled, busy, describedBy, onChange }: {
  label: string; checked: boolean; disabled?: boolean; busy?: boolean; describedBy?: string; onChange: (on: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={checked} aria-describedby={describedBy}
      disabled={disabled} aria-disabled={disabled || busy || undefined} onClick={() => { if (!busy) onChange(!checked); }}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition disabled:opacity-40 aria-disabled:opacity-40 ${RING} ${checked ? 'border-sky-500 bg-sky-500' : 'border-zinc-700 bg-zinc-900'}`}>
      <span aria-hidden className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full shadow transition-transform ${checked ? 'translate-x-4 bg-white' : 'translate-x-0 bg-zinc-500'}`} />
    </button>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    let result = 'Copied';
    try { await navigator.clipboard.writeText(text); } catch { result = 'Couldn’t copy'; }
    setSaid(result);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(''), 2000);
  };
  return (
    <>
      <button type="button" aria-label={label} onClick={() => void copy()} className={`rounded border border-zinc-700 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 ${RING}`}>Copy</button>
      <span aria-live="polite" className="text-[11px] text-zinc-400">{said}</span>
    </>
  );
}

/** What is in it closes with Escape instead of Settings. */
export function CloseOnEscape({ onEscape, children }: { onEscape: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useSkillEscape(root, onEscape);
  return <div ref={root}>{children}</div>;
}

/** A question asked in place. Focus starts on the safe answer. */
export function Ask({ title, yes, no, busy, error, onYes, onNo, children }: {
  title: string; yes: string; no: string; busy?: boolean; error?: string | null; onYes: () => void; onNo: () => void; children?: ReactNode;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  useEffect(() => { safe.current?.focus(); }, []);
  return (
    <div role="alertdialog" aria-label={title} className="flex min-w-0 flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-zinc-300">
      <p className="break-words font-medium text-zinc-100">{title}</p>
      {children}
      {error && <Note tone="bad" alert>{error}</Note>}
      <div className="flex flex-wrap gap-2">
        <button ref={safe} type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) onNo(); }} className={SECONDARY}>{no}</button>
        <button type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) onYes(); }}
          className={`rounded-md border border-red-500/50 px-3 py-1.5 text-xs text-zinc-100 hover:bg-red-500/20 aria-disabled:opacity-40 ${RING}`}>{yes}</button>
      </div>
    </div>
  );
}
