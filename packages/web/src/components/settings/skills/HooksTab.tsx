import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { extrasApi, type AgentHook, type ExtrasList, type SkillAgentId } from '../../../apiSkills';
import { AgentIcon } from '../AgentIcon';
import { CopyButton, FIELD, Note, RING, SECONDARY } from './SkillBits';
import { errorCode, say, whereKey } from './skillUi';

export type HooksTabProps = { host: string; worktree?: string };

// Shared with the Plugins tab, which reads the same list.
export const AGENTS: { id: SkillAgentId; label: string }[] = [
  { id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }, { id: 'opencode', label: 'OpenCode' }, { id: 'pi', label: 'Pi' },
];
export const agentLabel = (id: SkillAgentId) => AGENTS.find((a) => a.id === id)?.label ?? id;
/** /Users/me/.claude/settings.json → ~/.claude/settings.json */
export const shortPath = (p: string) => p.replace(/^(?:\/(?:Users|home)\/[^/]+|\/root)(?=\/|$)/, '~');

type Loaded = { key: string; list: ExtrasList } | { key: string; error: unknown };

/** Loads the list, says how that went, and hands it to `children` once it is here. */
export function Extras({ host, worktree, what, children }: HooksTabProps & { what: 'hooks' | 'plugins'; children: (list: ExtrasList) => ReactNode }) {
  const key = whereKey({ host, worktree });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Only the last load counts, whatever order the answers come in.
  const loads = useRef(0);
  const load = useCallback(async () => {
    const n = ++loads.current;
    setLoaded(null);
    const next: Loaded = await extrasApi.list({ host, worktree }).then((list) => ({ key, list }), (error: unknown) => ({ key, error }));
    if (n === loads.current) setLoaded(next);
  }, [host, worktree, key]);
  useEffect(() => { void load(); return () => { loads.current++; }; }, [load]);

  if (loaded?.key !== key) return <p role="status" className="text-sm text-zinc-500">Loading {what}…</p>;
  if ('error' in loaded) {
    const offline = errorCode(loaded.error) === 'CLOUD_UNREACHABLE';
    // An older Strado on the other machine has never heard of this list.
    const old = host !== 'local' && /\bnot found\b/i.test((loaded.error as Error | null)?.message ?? '');
    return (
      <Note tone={offline || old ? 'warn' : 'bad'} alert>
        <p>{offline ? `This machine is offline. Its ${what} show up here when it’s back.` : old ? `Update Strado on this machine to see its ${what}.` : `Couldn’t load the ${what}. ${say(loaded.error)}`}</p>
        <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Retry</button>
      </Note>
    );
  }
  const { problems } = loaded.list;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {children(loaded.list)}
      {problems.length > 0 && (
        <section aria-label="Worth knowing" className="min-w-0 text-xs text-zinc-500">
          <h3 className="font-medium text-zinc-400">Worth knowing</h3>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-4">{problems.map((p) => <li key={p} className="break-words">{p}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

/** A filter that only offers what is there, and forgets a choice that is not. */
export function Pick<T extends string>({ label, any, options, value, onChange }: {
  label: string; any: string; options: { id: T; label: string; count: number }[]; value: string; onChange: (v: string) => void;
}) {
  const here = options.filter((o) => o.count > 0);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD} sm:w-48`}>
      <option value="">{any}</option>
      {here.map((o) => <option key={o.id} value={o.id}>{o.label} ({o.count})</option>)}
    </select>
  );
}
export const chosen = (value: string, all: string[]) => (all.includes(value) ? value : '');

const OWNERS: { id: AgentHook['owner']; label: string }[] = [
  { id: 'you', label: 'Your settings' }, { id: 'project', label: 'This project' }, { id: 'plugin', label: 'A plugin' }, { id: 'strado', label: 'Strado' },
];
const ownerText = (h: AgentHook) => (h.owner === 'plugin' && h.from ? `Plugin: ${h.from}` : OWNERS.find((o) => o.id === h.owner)?.label ?? h.owner);

/** One line for a command: the one script it runs, else how it starts. */
export function brief(h: AgentHook): string {
  if (h.owner === 'strado') return 'Tells Strado what the agent is doing';
  const scripts = new Set([...h.command.matchAll(/[\w.-]+\.(?:mjs|cjs|js|ts|sh|py|rb|ps1|cmd|bat)(?![\w.-])/g)].map((m) => m[0]));
  if (scripts.size === 1) return `Runs ${[...scripts][0]}`;
  // A program's name says more than the folder it is in.
  return h.command.replace(/"[^"]*[\\/]([^"\\/]+)"/g, '$1').replace(/\s+/g, ' ');
}

type Row = { first: AgentHook; limits: string[]; files: string[]; events: string[] };
/** The same command set up more than once for a moment is one row. */
function rowsOf(hooks: AgentHook[]): Row[] {
  const rows = new Map<string, { first: AgentHook; all: AgentHook[] }>();
  for (const h of hooks) {
    const k = [h.agent, h.owner, h.from ?? '', h.command].join('\n');
    const row = rows.get(k);
    if (row) row.all.push(h); else rows.set(k, { first: h, all: [h] });
  }
  const each = (values: string[]) => [...new Set(values)];
  return [...rows.values()].map(({ first, all }) => ({
    first, files: each(all.map((h) => h.file)), events: each(all.map((h) => h.event)),
    // One entry without a limit runs it every time.
    limits: all.every((h) => h.matcher) ? each(all.map((h) => h.matcher!.replace(/(?<=\w)\|(?=\w)/g, ', '))) : [],
  }));
}

function HookRow({ row: { first: h, limits, files, events } }: { row: Row }) {
  const line = brief(h);
  return (
    <li>
      <details className="group min-w-0">
        <summary className={`flex cursor-pointer list-none flex-col gap-1 px-4 py-2.5 hover:bg-zinc-900 sm:flex-row sm:items-center sm:gap-4 [&::-webkit-details-marker]:hidden ${RING} focus-visible:-outline-offset-2`}>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="shrink-0 text-zinc-500 transition-transform group-open:rotate-90"><path d="m9 18 6-6-6-6" /></svg>
            <span className="min-w-0">
              <span className={`block truncate text-sm text-zinc-200 ${h.owner === 'strado' || line.startsWith('Runs ') ? '' : 'font-mono text-xs'}`}>{line}</span>
              {limits.length > 0 && <span className="block truncate text-xs text-zinc-500">Only for {limits.join('; ')}</span>}
            </span>
          </span>
          <span className="min-w-0 shrink-0 pl-5 text-xs sm:w-44 sm:pl-0 sm:text-right">
            <span className="flex sm:justify-end"><AgentIcon id={h.agent} name={agentLabel(h.agent)} /></span>
            <span className="mt-1 block truncate text-zinc-500">{ownerText(h)}</span>
          </span>
        </summary>
        <dl className="flex min-w-0 flex-col gap-2 border-t border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs">
          <div className="min-w-0">
            <dt className="flex items-center gap-2 text-zinc-500">Full command <CopyButton text={h.command} label="Copy command" /></dt>
            <dd className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all font-mono text-zinc-300">{h.command}</dd>
          </div>
          <div className="min-w-0"><dt className="text-zinc-500">Set up in</dt>{files.map((f) => <dd key={f} title={f} className="break-all font-mono text-zinc-300">{shortPath(f)}</dd>)}</div>
          <div className="min-w-0"><dt className="text-zinc-500">{agentLabel(h.agent)} calls this moment</dt><dd className="break-all font-mono text-zinc-300">{events.join(', ')}</dd></div>
        </dl>
      </details>
    </li>
  );
}

export function HooksTab(props: HooksTabProps) {
  const [filters, setFilters] = useState({ agent: '', owner: '' });
  return <Extras {...props} what="hooks">{(list) => <Hooks hooks={list.hooks} filters={filters} onFilters={setFilters} />}</Extras>;
}

function Hooks({ hooks, filters, onFilters }: { hooks: AgentHook[]; filters: { agent: string; owner: string }; onFilters: (f: { agent: string; owner: string }) => void }) {
  const agent = chosen(filters.agent, hooks.map((h) => h.agent));
  const owner = chosen(filters.owner, hooks.map((h) => h.owner));
  const moments = useMemo(() => {
    const by = new Map<string, AgentHook[]>();
    for (const h of hooks) if ((!agent || h.agent === agent) && (!owner || h.owner === owner)) by.set(h.when, [...(by.get(h.when) ?? []), h]);
    return [...by].map(([when, all]) => ({ when, rows: rowsOf(all) }));
  }, [hooks, agent, owner]);

  const about = <p className="text-xs text-zinc-500">You can look at hooks here, not change them yet. Claude’s can be changed in Settings → Coding agents. OpenCode and Pi use plugins instead of hooks, so theirs are under Plugins.</p>;
  if (hooks.length === 0) {
    return (
      <>
        <div className="rounded-lg border border-zinc-800 px-4 py-5">
          <p className="text-sm text-zinc-300">No hooks to show. A hook is a command an agent runs by itself at a set moment, like checking the code after every edit.</p>
        </div>
        {about}
      </>
    );
  }
  const count = (key: 'agent' | 'owner', id: string) => hooks.filter((h) => h[key] === id).length;
  const shown = moments.reduce((n, m) => n + m.rows.length, 0);
  return (
    <>
      {about}
      <div className="flex flex-wrap items-center gap-2">
        <Pick label="Agent" any="Any agent" value={agent} onChange={(v) => onFilters({ agent: v, owner })} options={AGENTS.map((a) => ({ ...a, count: count('agent', a.id) }))} />
        <Pick label="Added by" any="Added by anyone" value={owner} onChange={(v) => onFilters({ agent, owner: v })} options={OWNERS.map((o) => ({ ...o, count: count('owner', o.id) }))} />
      </div>
      {shown === 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          <p role="status">No hooks match.</p>
          <button type="button" onClick={() => onFilters({ agent: '', owner: '' })} className={SECONDARY}>Clear filters</button>
        </div>
      )}
      {moments.map(({ when, rows }) => (
        <section key={when} aria-label={when} className="min-w-0">
          <h3 className="text-sm font-medium text-zinc-300">{when} <span className="font-normal text-zinc-500">({rows.length})</span></h3>
          <ul className="mt-2 flex flex-col divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800">
            {rows.map((row) => <HookRow key={row.first.id} row={row} />)}
          </ul>
        </section>
      ))}
    </>
  );
}
