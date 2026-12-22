import { useRef, useState } from 'react';
import type { McpAgent, McpAgentId, McpAgentUse, McpServer, McpSettings } from '../../../apiMcp';
import { AgentIcon } from '../AgentIcon';
import { Ask, Note, SECONDARY, SkillSwitch, RING } from './SkillBits';
import { andList, useSkillEscape } from './skillUi';

/** What it runs or connects to, in one line. */
export function mcpSummary(s: McpSettings | undefined): string {
  if (!s) return 'Its settings can’t be read.';
  return s.kind === 'local' ? `Runs ${[s.command, ...s.args].map((t) => t.text).join(' ')}` : `Connects to ${s.url.text}`;
}
export function mcpSource(s: McpServer): string {
  if (s.source === 'yours') return 'Yours';
  if (s.source === 'strado') return 'Strado';
  return `${s.source === 'plugin' ? 'Plugin' : 'Project'}: ${s.from}`;
}
export type Said = { text: string; bad: boolean };
const has = (u: McpAgentUse) => u.state === 'on' || u.state === 'off';

function Settings({ use, label }: { use: McpAgentUse; label: string }) {
  const s = use.settings;
  if (!s) return null;
  const named = s.kind === 'local' ? s.env : s.headers;
  return (
    <div className="min-w-0 rounded-md border border-zinc-800 px-3 py-2">
      <p className="text-xs font-medium text-zinc-300">{label}</p>
      <p className="break-all font-mono text-[11px] text-zinc-400">{mcpSummary(s)}</p>
      {s.kind === 'local' && s.cwd && <p className="break-all text-[11px] text-zinc-500">Starts in {s.cwd.text}</p>}
      {named.length > 0 && <p className="break-words text-[11px] text-zinc-500">{s.kind === 'local' ? 'Variables' : 'Headers'}: {named.map((n) => (n.from ? `${n.name} (from ${n.from})` : n.name)).join(', ')}. Values are hidden.</p>}
      {use.extras && <p className="break-words text-[11px] text-zinc-500">Also set here: {use.extras.join(', ')}</p>}
    </div>
  );
}

/** Closes with Escape instead of Settings, and gives the keyboard back to what opened it. */
function Inside({ onEscape, children }: { onEscape: () => void; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useSkillEscape(root, onEscape);
  return <div ref={root}>{children}</div>;
}

export function McpRow({ server, agents, said, busy, onSwitch, onEdit, onRemove }: {
  server: McpServer; agents: McpAgent[]; said: Partial<Record<McpAgentId, Said>>; busy: (id: McpAgentId) => boolean;
  onSwitch: (id: McpAgentId, on: boolean, from?: McpAgentId) => void; onEdit: (from: McpAgentId) => void; onRemove: (agents: McpAgentId[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<{ copyTo: McpAgentId } | 'remove' | null>(null);
  const [from, setFrom] = useState<McpAgentId[]>([]);
  const row = useRef<HTMLLIElement>(null);
  const label = (id: McpAgentId) => agents.find((a) => a.id === id)?.label ?? id;
  const close = () => { setAsking(null); row.current?.querySelector<HTMLElement>('[data-more]')?.focus(); };

  const present = server.agents.filter(has);
  // One card for the agents that agree, then one for each that differs.
  const groups = [present.filter((u) => !u.different), ...present.filter((u) => u.different).map((u) => [u])].filter((g) => g.length);
  const differ = groups.length > 1;
  const changeable = present.filter((u) => !u.fixed);
  const names = (g: McpAgentUse[]) => andList(g.map((u) => label(u.id)));
  const flip = (u: McpAgentUse) => {
    if (u.state === 'absent' && differ) setAsking({ copyTo: u.id });
    else onSwitch(u.id, u.state !== 'on', u.state === 'absent' ? groups[0]?.[0]?.id : undefined);
  };
  return (
    <li ref={row} className="flex min-w-0 flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-3" data-mcp={server.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span data-testid="mcp-name" className="break-all text-sm font-medium text-zinc-100">{server.name}</span>
            <span className="max-w-full truncate rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">{mcpSource(server)}</span>
            {differ && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-zinc-300 ring-1 ring-inset ring-amber-500/40">Settings differ</span>}
          </div>
          <p className="break-all text-xs text-zinc-500">{mcpSummary(groups[0]?.[0]?.settings)}</p>
        </div>
        <button type="button" data-more aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} details of ${server.name}`} onClick={() => { setOpen(!open); setAsking(null); }} className={`rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 ${RING}`}>{open ? 'Hide details' : 'Details'}</button>
      </div>
      <div role="group" aria-label={`Agents that use ${server.name}`} className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
        {server.agents.map((u) => {
          const agent = agents.find((a) => a.id === u.id);
          const missing = agent && !agent.installed && u.state === 'absent';
          const word = missing ? 'Not installed' : { on: 'On', off: 'Off', absent: 'Not added', unknown: 'Can’t tell' }[u.state];
          // A locked server and an unreadable file are each explained once, above.
          const why = said[u.id]?.text ?? (server.locked || u.state === 'unknown' ? undefined : u.fixed) ?? u.note;
          const id = `mcp-${server.id}-${u.id}-why`.replace(/\s/g, '_');
          return (
            <div key={u.id} className="min-w-0">
              <div className="flex items-center gap-2">
                <SkillSwitch label={`${server.name} in ${label(u.id)}`} checked={u.state === 'on'} disabled={!!server.locked || !!u.fixed || !!missing} busy={busy(u.id)} describedBy={why ? id : undefined} onChange={() => flip(u)} />
                <AgentIcon id={u.id} name={label(u.id)} />
                <span className="text-[11px] text-zinc-500">{word}</span>
              </div>
              {why && <p id={id} role={said[u.id]?.bad ? 'alert' : undefined} className={`mt-1 break-words text-[11px] ${said[u.id]?.bad ? 'text-red-500' : 'text-zinc-500'}`}>{why}</p>}
            </div>
          );
        })}
      </div>
      {asking && asking !== 'remove' && (
        <Inside onEscape={close}>
          <div role="group" aria-label={`Settings for ${label(asking.copyTo)}`} className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-zinc-300">
            <span>Agents have different settings for it. Which should {label(asking.copyTo)} get?</span>
            {groups.map((g, n) => <button key={g[0]!.id} type="button" autoFocus={n === 0} onClick={() => { onSwitch(asking.copyTo, true, g[0]!.id); close(); }} className={SECONDARY}>The one in {names(g)}</button>)}
            <button type="button" onClick={close} className={SECONDARY}>Cancel</button>
          </div>
        </Inside>
      )}
      {open && (
        <div className="flex min-w-0 flex-col gap-2">
          {server.locked && <Note>{server.locked}</Note>}
          {groups.map((g) => (
            <div key={g[0]!.id} className="flex min-w-0 flex-col gap-1.5">
              <Settings use={{ ...g[0]!, extras: g.length === 1 ? g[0]!.extras : undefined }} label={`In ${names(g)}`} />
              {g.length > 1 && g.filter((u) => u.extras).map((u) => <p key={u.id} className="break-words text-[11px] text-zinc-500">Also set in {label(u.id)}: {u.extras!.join(', ')}</p>)}
              {!server.locked && g.some((u) => u.rev && !u.fixed) && (
                <button type="button" onClick={() => onEdit(g.find((u) => u.rev && !u.fixed)!.id)} className={`${SECONDARY} self-start`}>{differ ? `Edit in ${names(g)}` : 'Edit'}</button>
              )}
            </div>
          ))}
          {!server.locked && changeable.length > 0 && (asking === 'remove' ? (
            <Inside onEscape={close}>
              <Ask title={`Remove ${server.name}?`} no="Keep it" yes="Remove" onNo={close} onYes={() => { if (from.length) { onRemove(from); setAsking(null); } }}>
                <p>Its settings are taken out of the agents you tick. A backup of each changed file, keys included, stays in a .backups folder beside it. To only pause it, use the switches instead.</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {changeable.map((u) => (
                    <label key={u.id} className="flex items-center gap-1.5">
                      <input type="checkbox" className="accent-sky-500" checked={from.includes(u.id)} onChange={(e) => setFrom(e.target.checked ? [...from, u.id] : from.filter((x) => x !== u.id))} /><AgentIcon id={u.id} />{label(u.id)}
                    </label>
                  ))}
                </div>
              </Ask>
            </Inside>
          ) : <button type="button" onClick={() => { setFrom(changeable.map((u) => u.id)); setAsking('remove'); }} className={`${SECONDARY} self-start`}>Remove…</button>)}
        </div>
      )}
    </li>
  );
}
