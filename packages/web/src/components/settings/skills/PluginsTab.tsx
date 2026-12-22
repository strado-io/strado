import { useState } from 'react';
import type { AgentPlugin } from '../../../apiSkills';
import { AgentIcon } from '../AgentIcon';
import { AGENTS, agentLabel, chosen, Extras, Pick, shortPath } from './HooksTab';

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

function PluginRow({ plugin: p }: { plugin: AgentPlugin }) {
  const brings = bringsText(p);
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <h4 className="min-w-0 break-words text-sm font-medium text-zinc-200">{p.name}</h4>
          {p.version && <span title={p.version} className="max-w-40 truncate text-xs text-zinc-500">{p.version}</span>}
        </div>
        {p.description && <p className="mt-0.5 line-clamp-3 break-words text-xs text-zinc-400" title={p.description}>{p.description}</p>}
        {brings && <p className="mt-1 text-xs text-zinc-500">{brings}</p>}
      </div>
      <div className="min-w-0 shrink-0 text-xs sm:w-44 sm:text-right">
        <p className={p.enabled ? 'text-zinc-300' : 'text-zinc-500'}>{p.enabled ? 'On' : 'Off'}</p>
        {p.from && <p className="truncate text-zinc-500" title={p.from}>From {shortPath(p.from)}</p>}
      </div>
    </li>
  );
}

export function PluginsTab(props: PluginsTabProps) {
  const [filter, setFilter] = useState('');
  return <Extras {...props} what="plugins">{(list) => <Plugins plugins={list.plugins} filter={filter} onFilter={setFilter} />}</Extras>;
}

function Plugins({ plugins, filter, onFilter }: { plugins: AgentPlugin[]; filter: string; onFilter: (agent: string) => void }) {
  const about = <p className="text-xs text-zinc-500">You can look at plugins here, not change them yet. Claude’s can be turned on and off in Settings → Coding agents.</p>;
  if (plugins.length === 0) {
    return (
      <>
        <div className="rounded-lg border border-zinc-800 px-4 py-5">
          <p className="text-sm text-zinc-300">No plugins to show. A plugin adds several things to an agent at once, such as skills, hooks and commands. You install one from inside the agent.</p>
        </div>
        {about}
      </>
    );
  }
  const agent = chosen(filter, plugins.map((p) => p.agent));
  const groups = AGENTS.map((a) => ({ ...a, items: plugins.filter((p) => p.agent === a.id) }));
  return (
    <>
      {about}
      <Pick label="Agent" any="Any agent" value={agent} onChange={onFilter} options={groups.map((g) => ({ id: g.id, label: g.label, count: g.items.length }))} />
      {groups.filter((g) => g.items.length > 0 && (!agent || g.id === agent)).map((g) => (
        <section key={g.id} aria-label={agentLabel(g.id)} className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-medium text-zinc-300"><AgentIcon id={g.id} />{g.label} <span className="font-normal text-zinc-500">({g.items.length})</span></h3>
          <ul className="mt-2 flex flex-col divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800">
            {g.items.map((p) => <PluginRow key={p.id} plugin={p} />)}
          </ul>
        </section>
      ))}
    </>
  );
}
