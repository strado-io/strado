import { useRef, useState } from 'react';
import { extrasApi, type AgentPlugin, type ExtraChange, type ExtrasList, type SkillAgentId } from '../../../apiSkills';
import { AgentFilter, AGENTS, agentLabel, AgentSwitches, Chevron, Empty, LIST, Notes, Toolbar } from './AgentBits';
import { Extras, Removing } from './HooksTab';
import { PluginAdd } from './PluginAdd';
import { Ask, Note, RING, SECONDARY } from './SkillBits';
import { say, shortPath } from './skillUi';

export type PluginsTabProps = { host: string; worktree?: string };

const many = (n: number, one: string, more = `${one}s`) => (n ? [`${n} ${n === 1 ? one : more}`] : []);
/** "14 skills, 2 hooks" */
export function bringsText(p: AgentPlugin): string {
  const { skills, hooks, commands, mcp } = p.brings;
  const parts = [...many(skills, 'skill'), ...many(hooks, 'hook'), ...many(commands, 'command'), ...many(mcp, 'MCP server')];
  if (parts.length) return parts.join(', ');
  // OpenCode's and Pi's are programs: nothing in their files says what they add.
  return p.agent === 'opencode' || p.agent === 'pi' ? 'Runs its own code' : '';
}

function PluginRow({ name, plugins, busy, error, onFlip, onRemove }: {
  name: string; plugins: AgentPlugin[]; busy?: string; error?: string; onFlip: (p: AgentPlugin, on: boolean) => void; onRemove: (p: AgentPlugin) => void;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const about = plugins.find((p) => p.description)?.description;
  return (
    <li className="min-w-0 py-2.5">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setAsking(null); }} className={`group flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1 text-left text-zinc-500 ${RING}`}>
          <Chevron open={open} />
          <span className="min-w-0"><span data-testid="plugin-name" className="block truncate text-sm font-medium text-zinc-200 group-hover:text-zinc-50">{name}</span><span className="block truncate text-xs">{about || bringsText(plugins[0]!)}</span></span>
        </button>
        <AgentSwitches name={name} onFlip={(id, on) => onFlip(plugins.find((p) => p.agent === id)!, on)}
          slots={AGENTS.map((a) => { const p = plugins.find((x) => x.agent === a.id); return p ? { id: a.id, on: p.enabled, busy: busy === p.id, fixed: p.canToggle ? undefined : p.canRemove ? 'This one can’t be paused, only removed.' : `Change it in ${a.label} itself.` } : null; })}>
          {error && <p role="alert" className="max-w-72 break-words text-xs text-red-500 sm:text-right">{error}</p>}
        </AgentSwitches>
      </div>
      {open && (
        <div className="mt-2 flex min-w-0 flex-col gap-3 pl-7 text-xs text-zinc-400">
          {about && <p className="max-w-prose break-words">{about}</p>}
          {plugins.map((p) => (
            <div key={p.id} className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-zinc-300">{agentLabel(p.agent)}</span>
                <span className="min-w-0 break-words text-zinc-500">{[bringsText(p), p.version && `Version ${p.version}`, p.from && `From ${shortPath(p.from)}`].filter(Boolean).join('. ')}</span>
                {p.canRemove && asking !== p.id && <button type="button" aria-label={`Remove ${name} from ${agentLabel(p.agent)}`} onClick={() => setAsking(p.id)} className={`${SECONDARY} ml-auto !py-1`}>Remove</button>}
              </div>
              {asking === p.id && <Removing onEscape={() => setAsking(null)}><Ask title={`Remove ${name} from ${agentLabel(p.agent)}?`} no="Keep it" yes={busy === p.id ? 'Removing…' : 'Remove'} busy={busy === p.id} onNo={() => setAsking(null)} onYes={() => onRemove(p)}><p>Its skills, hooks and tools go with it{p.agent === 'claude' ? ', and so does anything it saved' : ''}. You can install it again later.</p></Ask></Removing>}
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

export function PluginsTab(props: PluginsTabProps) {
  return <Extras {...props} what="plugins">{(list, reload) => <Plugins list={list} reload={reload} host={props.host} />}</Extras>;
}

function Plugins({ list, reload, host }: { list: ExtrasList; reload: () => Promise<void>; host: string }) {
  const { plugins } = list;
  const [only, setOnly] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const act = async (name: string, p: AgentPlugin, run: () => Promise<ExtraChange>) => {
    if (busy[name]) return;
    setBusy((b) => ({ ...b, [name]: p.id })); setSaid(null);
    setFailed(({ [name]: _, ...rest }) => rest);
    try {
      const { results } = await run();
      const bad = results.find((r) => !r.ok);
      if (bad) setFailed((f) => ({ ...f, [name]: bad.error ?? 'That didn’t work.' }));
      setSaid(results.find((r) => r.ok && r.note)?.note ?? null);
    } catch (err) { setFailed((f) => ({ ...f, [name]: say(err) })); }
    await reload();
    setBusy(({ [name]: _, ...rest }) => rest);
  };
  if (adding) {
    return <PluginAdd host={host} first={(only || 'claude') as SkillAgentId} onInstalled={() => void reload()}
      onBack={() => { setAdding(false); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-add]')?.focus()); }} />;
  }
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // The same plugin in several agents is one row. Two of a name in one agent stay apart.
  const rows = new Map<string, { name: string; plugins: AgentPlugin[] }>();
  for (const p of plugins) {
    if ((only && p.agent !== only) || !words.every((w) => `${p.name} ${p.description} ${p.from ?? ''}`.toLowerCase().includes(w))) continue;
    let key = p.name.toLowerCase();
    while (rows.get(key)?.plugins.some((x) => x.agent === p.agent)) key += '+';
    const row = rows.get(key);
    if (row) row.plugins.push(p); else rows.set(key, { name: p.name, plugins: [p] });
  }
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-6">
      <Toolbar filter={<AgentFilter value={only} onChange={setOnly} agents={AGENTS.map((a) => ({ ...a, count: plugins.filter((p) => p.agent === a.id).length }))} />}
        search={plugins.length > 8 ? { label: 'Search plugins', value: search, onChange: setSearch } : undefined} add={{ label: 'Add plugin', onClick: () => setAdding(true) }} />
      {said && <div role="status"><Note>{said}</Note></div>}
      {plugins.length === 0 ? <Empty title="Give an agent a whole set of abilities at once">A plugin is a bundle someone made, with skills, hooks and tools that work together.</Empty>
        : rows.size === 0 ? <p role="status" className="text-sm text-zinc-400">No plugins match.</p>
        : (
          <ul aria-label="Plugins" className={LIST}>
            {[...rows].sort(([a], [b]) => a.localeCompare(b)).map(([key, r]) => (
              <PluginRow key={key} {...r} busy={busy[key]} error={failed[key]} onFlip={(p, on) => void act(key, p, () => extrasApi.switchPlugin(p.id, on, host))} onRemove={(p) => void act(key, p, () => extrasApi.removePlugin(p.id, host))} />
            ))}
          </ul>
        )}
      <Notes items={list.problems} />
    </div>
  );
}
