// What the four tabs share: agents as icons you filter by, switch on and pick,
// and the toolbar, rows and folds around them.
import { useState, type ReactNode } from 'react';
import type { SkillAgentId } from '../../../apiSkills';
import { AgentIcon } from '../AgentIcon';
import { FIELD, PRIMARY, RING } from './SkillBits';

export const AGENTS: { id: SkillAgentId; label: string }[] = [
  { id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }, { id: 'opencode', label: 'OpenCode' }, { id: 'pi', label: 'Pi' },
];
export const agentLabel = (id: SkillAgentId) => AGENTS.find((a) => a.id === id)?.label ?? id;

/** One button per agent, to show only what it has. */
export function AgentFilter({ agents, value, onChange }: { agents: { id: SkillAgentId; label: string; count: number }[]; value: string; onChange: (id: string) => void }) {
  const chip = (on: boolean) => `flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors ${RING} ${on ? 'border-zinc-500 bg-zinc-800 text-zinc-100' : 'border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`;
  return (
    <div role="group" aria-label="Show one agent" className="flex flex-wrap items-center gap-1">
      <button type="button" aria-pressed={!value} onClick={() => onChange('')} className={chip(!value)}>All</button>
      {agents.map((a) => (
        <button key={a.id} type="button" aria-pressed={value === a.id} aria-label={`${a.label}, ${a.count}`} title={a.label} onClick={() => onChange(value === a.id ? '' : a.id)} className={chip(value === a.id)}>
          <AgentIcon id={a.id} /><span className="tabular-nums">{a.count}</span>
        </button>
      ))}
    </div>
  );
}

/** `Add`, the agents to show, and a search: the same line on top of every tab. */
export function Toolbar({ filter, search, add }: {
  filter?: ReactNode; search?: { label: string; value: string; onChange: (v: string) => void }; add?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {filter}
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
        {search && <input type="search" aria-label={search.label} placeholder="Search" value={search.value} onChange={(e) => search.onChange(e.target.value)} className={`${FIELD} max-w-56 flex-1`} />}
        {add && <button type="button" data-add onClick={add.onClick} className={`${PRIMARY} shrink-0 whitespace-nowrap`}>{add.label}</button>}
      </div>
    </div>
  );
}

/** `fixed`: why it can't be switched here. */
export type Slot = { id: SkillAgentId; on: boolean; fixed?: string; busy?: boolean };
/**
 * The agents a thing works in, as switches: lit is on, faded is off. `slots`
 * holds a place for every agent, so the icons line up from row to row.
 */
export function AgentSwitches({ name, slots, onFlip, children }: { name: string; slots: (Slot | null)[]; onFlip: (id: SkillAgentId, on: boolean) => void; children?: ReactNode }) {
  const [why, setWhy] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-1 sm:items-end">
      <div role="group" aria-label={`Agents with ${name}`} className="flex gap-1.5">
        {slots.map((s, n) => (s ? (
          <button key={s.id} type="button" role="switch" aria-checked={s.on} aria-disabled={!!s.fixed || s.busy || undefined} aria-label={`${name} in ${agentLabel(s.id)}`}
            title={s.fixed ? `${agentLabel(s.id)}: ${s.on ? 'on' : 'off'}. ${s.fixed}` : `${agentLabel(s.id)}: ${s.on ? 'on. Click to turn off' : 'off. Click to turn on'}`}
            onClick={() => { if (s.fixed) setWhy(why === s.fixed ? null : s.fixed); else if (!s.busy) { setWhy(null); onFlip(s.id, !s.on); } }}
            className={`rounded-lg border p-1 transition ${RING} ${s.busy ? 'animate-pulse' : ''} ${s.on ? 'border-zinc-600 bg-zinc-800/80' : 'border-transparent [&>*]:opacity-30 [&>*]:grayscale'} ${s.fixed ? 'cursor-help' : 'hover:bg-zinc-800 hover:[&>*]:opacity-90'}`}>
            <AgentIcon id={s.id} />
          </button>
        ) : <span key={`none-${n}`} aria-hidden className="h-[30px] w-[30px]" />))}
      </div>
      {children}
      {why && <p role="status" className="max-w-64 break-words text-xs text-zinc-400 sm:text-right">{why}</p>}
    </div>
  );
}

/** Which agents get it, as tiles. */
export function AgentPick({ agents, picked, onChange, legend = 'Which agents?' }: {
  agents: { id: SkillAgentId; label: string; problem?: string }[]; picked: SkillAgentId[]; onChange: (ids: SkillAgentId[]) => void; legend?: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm text-zinc-200">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {agents.map((a) => (
          <label key={a.id} title={a.problem} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sky-500 ${a.problem ? 'cursor-not-allowed border-zinc-800 text-zinc-600' : picked.includes(a.id) ? 'border-sky-500 bg-sky-500/10 text-zinc-100' : 'border-zinc-700 text-zinc-400 hover:border-zinc-500'}`}>
            <input type="checkbox" className="sr-only" disabled={!!a.problem} checked={picked.includes(a.id)}
              onChange={(e) => onChange(agents.map((x) => x.id).filter((id) => (id === a.id ? e.target.checked : picked.includes(id))))} />
            <AgentIcon id={a.id} />{a.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const LIST = 'flex min-w-0 flex-col divide-y divide-zinc-800/80';
export const HEAD = 'text-sm font-medium text-zinc-200';

export function Chevron({ open }: { open: boolean }) {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}><path d="m9 18 6-6-6-6" /></svg>;
}

/** What came with something else: one line until it is wanted. `state`: kept by the caller, so it lasts while another view is open. */
export function Fold({ label, count, open: forced, state, children }: { label: string; count: number; open?: boolean; state?: [boolean, (open: boolean) => void]; children: ReactNode }) {
  const mine = useState(false);
  const [own, setOpen] = state ?? mine;
  const open = forced || own;
  if (!count) return null;
  return (
    <section aria-label={label} className="min-w-0">
      <button type="button" aria-expanded={open} disabled={forced} onClick={() => setOpen(!own)} className={`flex items-center gap-2 rounded text-sm text-zinc-400 hover:text-zinc-200 ${RING}`}>
        <Chevron open={open} />{label} <span className="tabular-nums text-zinc-500">{count}</span>
      </button>
      {open && <div className="mt-2 min-w-0">{children}</div>}
    </section>
  );
}

/** Nothing here yet: what this is. The way to start is the button above it. */
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-zinc-700 px-5 py-6">
      <p className="text-sm font-medium text-zinc-100">{title}</p>
      <p className="mt-1 max-w-prose text-sm text-zinc-400">{children}</p>
    </div>
  );
}

/** Things worth telling that nobody has to act on. */
export function Notes({ items }: { items: string[] }) {
  return <Fold label={items.length === 1 ? 'Note' : 'Notes'} count={items.length}><ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-zinc-400">{items.map((p) => <li key={p} className="break-words">{p}</li>)}</ul></Fold>;
}
