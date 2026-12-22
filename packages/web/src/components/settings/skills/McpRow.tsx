import { useRef, useState } from 'react';
import type { McpAgent, McpAgentId, McpAgentUse, McpServer, McpSettings } from '../../../apiMcp';
import { AgentPick, AgentSwitches, Chevron } from './AgentBits';
import { Ask, Note, SECONDARY, RING } from './SkillBits';
import { andList, useSkillEscape } from './skillUi';

/** What it runs or connects to, in one line. */
export function mcpSummary(s: McpSettings | undefined): string {
  if (!s) return 'Its settings can’t be read.';
  return s.kind === 'local' ? `Runs ${[s.command, ...s.args].map((t) => t.text).join(' ')}` : `Connects to ${s.url.text}`;
}
/** The same for a list: the site, or the program without its flags. */
export function mcpBrief(s: McpSettings | undefined): string {
  if (!s) return 'Its settings can’t be read';
  if (s.kind === 'remote') return /^\w+:\/\/([^/?#]+)/.exec(s.url.text)?.[1]?.replace(/^.*@/, '') ?? s.url.text;
  const file = (t: string) => t.split(/[\\/]/).pop() || t;
  const program = file(s.command.text);
  // For a program that runs others, what it runs says more. A package keeps its @scope/.
  const what = /^(npx|bunx|uvx|uv|node|bun|deno|python[\d.]*|sh|bash|zsh)(\.\w+)?$/.test(program) ? s.args.map((a) => a.text).find((a) => !a.startsWith('-') && a !== 'run') : undefined;
  return `Runs ${what ? (what.startsWith('@') ? what : file(what)) : program}`;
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
    <li ref={row} className="flex min-w-0 flex-col gap-3 py-3" data-mcp={server.id}>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <button type="button" data-more aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} details of ${server.name}`} onClick={() => { setOpen(!open); setAsking(null); }}
          className={`group flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1 text-left text-zinc-500 ${RING}`}>
          <Chevron open={open} />
          <span className="min-w-0">
            <span data-testid="mcp-name" className="block truncate text-sm font-medium text-zinc-200 group-hover:text-zinc-50">{server.name}</span>
            <span className="block truncate text-xs">{server.source === 'yours' ? '' : `${mcpSource(server)}. `}{mcpBrief(groups[0]?.[0]?.settings)}</span>
          </span>
        </button>
        <AgentSwitches name={server.name} onFlip={(id) => flip(server.agents.find((u) => u.id === id)!)}
          slots={agents.filter((a) => a.installed || server.agents.some((u) => u.id === a.id && has(u))).map((a) => {
            const u = server.agents.find((x) => x.id === a.id);
            return u ? { id: a.id, on: u.state === 'on', busy: busy(a.id), fixed: server.locked ?? u.fixed ?? (u.state === 'unknown' ? 'Its settings file can’t be read.' : undefined) } : null;
          })}>
          {server.agents.map((u) => { const s = said[u.id]; return s && <p key={u.id} role={s.bad ? 'alert' : undefined} className={`max-w-72 break-words text-xs sm:text-right ${s.bad ? 'text-red-500' : 'text-zinc-400'}`}>{label(u.id)}: {s.text}</p>; })}
        </AgentSwitches>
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
        <div className="flex min-w-0 flex-col gap-2 pl-6">
          {differ && <p className="text-xs text-zinc-400">Your agents have different settings for this one.</p>}
          {server.agents.map((u) => u.note && !said[u.id] && <p key={u.id} className="break-words text-xs text-zinc-400">{label(u.id)}: {u.note}</p>)}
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
                <p>To only pause it, click its icons instead. A backup of each changed file, keys included, stays in a .backups folder beside it.</p>
                <AgentPick legend="Remove it from" agents={changeable.map((u) => ({ id: u.id, label: label(u.id) }))} picked={from} onChange={setFrom} />
              </Ask>
            </Inside>
          ) : <button type="button" onClick={() => { setFrom(changeable.map((u) => u.id)); setAsking('remove'); }} className={`${SECONDARY} self-start`}>Remove…</button>)}
        </div>
      )}
    </li>
  );
}
