import { useContext, useEffect, useState } from 'react';
import { api } from '../../api';
import type { Worktree } from '../../types';
import { WorkspaceContext } from '../../contexts/WorkspaceContext';
import { AgentSetup } from './agents/AgentSetup';
import { HooksTab } from './skills/HooksTab';
import { McpTab } from './skills/McpTab';
import { PluginsTab } from './skills/PluginsTab';
import { SkillsTab } from './skills/SkillsTab';

const TABS = [
  { id: 'setup', label: 'Setup' }, { id: 'skills', label: 'Skills' }, { id: 'mcp', label: 'MCP' }, { id: 'hooks', label: 'Hooks' }, { id: 'plugins', label: 'Plugins' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Settings → Coding agents: how each one is set up and what it can do, in one place. */
export function AgentsPage({ initial = 'setup' }: { initial?: TabId }) {
  const workspace = useContext(WorkspaceContext);
  const [tab, setTab] = useState<TabId>(initial);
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
      {/* The bar over the page already says where this is. */}
      <div className="flex flex-wrap items-start justify-between gap-x-5 border-b border-zinc-800">
        <div role="tablist" aria-label="Coding agents" className="flex flex-wrap gap-5">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 pb-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${tab === t.id ? 'border-sky-500 text-zinc-100' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
              {t.label}
            </button>
          ))}
        </div>
        {(hosts.length > 0 || worktrees.length > 0) && (
          <select aria-label="Where" value={place} onChange={(e) => go(e.target.value)} className="-mt-1 mb-1 min-w-0 max-w-52 rounded-md border border-transparent bg-transparent py-1 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 focus:border-zinc-500 focus:outline-none">
            <option value="">This machine</option>
            {worktrees.length > 0 && <optgroup label="With one project’s own">{worktrees.map((w) => <option key={w.path} value={`dir:${w.path}`}>{w.meta?.title ?? w.path.split('/').pop()}</option>)}</optgroup>}
            {hosts.length > 0 && <optgroup label="Other machines">{hosts.map((h) => <option key={h.id} value={`host:${h.id}`} disabled={!h.online}>{h.label}{h.online ? '' : ' (offline)'}</option>)}</optgroup>}
          </select>
        )}
      </div>
      {/* Kept while another tab is open: it can hold edits that aren't saved yet. */}
      <div hidden={tab !== 'setup'}><AgentSetup {...where} /></div>
      {tab === 'skills' && <SkillsTab {...where} />}
      {tab === 'mcp' && <McpTab {...where} />}
      {tab === 'hooks' && <HooksTab {...where} />}
      {tab === 'plugins' && <PluginsTab {...where} />}
    </div>
  );
}
