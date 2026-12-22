import { useContext, useEffect, useState } from 'react';
import { api } from '../../../api';
import type { Worktree } from '../../../types';
import { WorkspaceContext } from '../../../contexts/WorkspaceContext';
import { HooksTab } from './HooksTab';
import { McpTab } from './McpTab';
import { PluginsTab } from './PluginsTab';
import { SkillsTab } from './SkillsTab';

const TABS = [
  { id: 'skills', label: 'Skills', help: 'Instructions an agent follows when a task calls for them, or when you type their name.' },
  { id: 'mcp', label: 'MCP', help: 'Servers that connect your agents to other tools, like Jira, Figma or a database.' },
  { id: 'hooks', label: 'Hooks', help: 'Commands that run by themselves at set moments, like when an agent finishes.' },
  { id: 'plugins', label: 'Plugins', help: 'Bundles of skills, hooks and commands, installed together.' },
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

  const select = 'w-full min-w-0 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 focus:border-zinc-500 focus:outline-none';
  const where = { host, worktree: host === 'local' ? worktree : undefined };
  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">Skills</h2>
        <p className="text-xs text-zinc-500">{TABS.find((t) => t.id === tab)!.help}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Skills, MCP, hooks and plugins" className="flex max-w-full flex-wrap gap-1 rounded-lg border border-zinc-800 bg-zinc-900/40 p-1">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${tab === t.id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap gap-2">
          {hosts.length > 0 && (
            <select aria-label="Machine" value={host} onChange={(e) => setHost(e.target.value)} className={`${select} sm:w-44`}>
              <option value="local">This machine</option>
              {hosts.map((h) => <option key={h.id} value={h.id} disabled={!h.online}>{h.label}{h.online ? '' : ' (offline)'}</option>)}
            </select>
          )}
          {host === 'local' && worktrees.length > 0 && (
            <select aria-label="Project" value={worktree ?? ''} onChange={(e) => setWorktree(e.target.value || undefined)} className={`${select} sm:w-52`}>
              <option value="">Everywhere</option>
              {worktrees.map((w) => <option key={w.path} value={w.path}>Also in {w.meta?.title ?? w.path.split('/').pop()}</option>)}
            </select>
          )}
        </div>
      </div>
      {tab === 'skills' && <SkillsTab {...where} />}
      {tab === 'mcp' && <McpTab {...where} />}
      {tab === 'hooks' && <HooksTab {...where} />}
      {tab === 'plugins' && <PluginsTab {...where} />}
    </div>
  );
}
