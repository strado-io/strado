import { useContext, useEffect, useState } from 'react';
import { api } from '../../../api';
import type { Worktree } from '../../../types';
import { WorkspaceContext } from '../../../contexts/WorkspaceContext';
import { HooksTab } from './HooksTab';
import { McpTab } from './McpTab';
import { PluginsTab } from './PluginsTab';
import { SkillsTab } from './SkillsTab';

const TABS = [
  { id: 'skills', label: 'Skills', title: 'Skills', help: 'Instructions your agents follow.' },
  { id: 'mcp', label: 'MCP', title: 'MCP servers', help: 'Apps and services your agents can use.' },
  { id: 'hooks', label: 'Hooks', title: 'Hooks', help: 'Commands that run by themselves while an agent works.' },
  { id: 'plugins', label: 'Plugins', title: 'Plugins', help: 'Ready-made bundles of skills, hooks and tools.' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Settings → Skills: what every coding agent on a machine can do, in one place. */
export function SkillsSection() {
  const workspace = useContext(WorkspaceContext);
  const [tab, setTab] = useState<TabId>('skills');
  const [host, setHost] = useState('local');
  const [hosts, setHosts] = useState<{ id: string; label: string; online: boolean }[]>([]);
  const [worktree, setWorktree] = useState<string | undefined>(undefined);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);

  useEffect(() => {
    let live = true;
    api.runners.list()
      .then(({ runners }) => { if (live) setHosts(runners.map((r) => ({ id: r.runnerId, label: r.name, online: r.online }))); })
      .catch(() => { /* no runners: this machine only */ });
    return () => { live = false; };
  }, []);

  const wsId = workspace?.workspace.id;
  useEffect(() => {
    if (!wsId) return;
    let live = true;
    api.worktrees.list(wsId).then((list) => { if (live) setWorktrees(list); }).catch(() => { /* no project skills to add */ });
    return () => { live = false; };
  }, [wsId]);

  const where = { host, worktree: host === 'local' ? worktree : undefined };
  const place = host !== 'local' ? `host:${host}` : worktree ? `dir:${worktree}` : '';
  const go = (v: string) => { setHost(v.startsWith('host:') ? v.slice(5) : 'local'); setWorktree(v.startsWith('dir:') ? v.slice(4) : undefined); };
  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">{TABS.find((t) => t.id === tab)!.title}</h2>
          <p className="mt-0.5 text-sm text-zinc-400">{TABS.find((t) => t.id === tab)!.help} Click an agent’s icon to turn one on or off.</p>
        </div>
        {(hosts.length > 0 || worktrees.length > 0) && (
          <select aria-label="Where" value={place} onChange={(e) => go(e.target.value)} className="max-w-52 min-w-0 rounded-md border border-transparent bg-transparent py-1 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 focus:border-zinc-500 focus:outline-none">
            <option value="">This machine</option>
            {worktrees.length > 0 && <optgroup label="With one project’s own">{worktrees.map((w) => <option key={w.path} value={`dir:${w.path}`}>{w.meta?.title ?? w.path.split('/').pop()}</option>)}</optgroup>}
            {hosts.length > 0 && <optgroup label="Other machines">{hosts.map((h) => <option key={h.id} value={`host:${h.id}`} disabled={!h.online}>{h.label}{h.online ? '' : ' (offline)'}</option>)}</optgroup>}
          </select>
        )}
      </div>
      <div role="tablist" aria-label="Skills, MCP, hooks and plugins" className="flex max-w-full flex-wrap gap-5 border-b border-zinc-800">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 pb-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${tab === t.id ? 'border-sky-500 text-zinc-100' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'skills' && <SkillsTab {...where} />}
      {tab === 'mcp' && <McpTab {...where} />}
      {tab === 'hooks' && <HooksTab {...where} />}
      {tab === 'plugins' && <PluginsTab {...where} />}
    </div>
  );
}
