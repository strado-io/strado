import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mcpApi, type McpAgentId, type McpChange, type McpList, type McpServer } from '../../../apiMcp';
import { McpForm } from './McpForm';
import { McpRow, mcpSource, mcpSummary, type Said } from './McpRow';
import { FIELD, Note, PRIMARY, SECONDARY } from './SkillBits';
import { errorCode, say, whereKey, type SkillWhere } from './skillUi';

export type McpTabProps = { host: string; worktree?: string };
type Loaded = { key: string; list: McpList } | { key: string; error: string; offline: boolean };
type View = { n: number; where: SkillWhere; list: McpList; edit?: { server: McpServer; from: McpAgentId } };
type SaidMap = Record<string, Partial<Record<McpAgentId, Said>>>;

export function McpTab({ host, worktree }: McpTabProps) {
  const where: SkillWhere = { host, worktree };
  const key = whereKey(where);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [search, setSearch] = useState('');
  const [said, setSaid] = useState<SaidMap>({});
  const [busy, setBusy] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const views = useRef(0);
  const current = useRef(key);
  current.current = key;

  // Only the last load counts, whatever order the answers come in.
  const loads = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const n = ++loads.current;
    if (!quiet) setLoaded(null);
    try {
      const list = await mcpApi.list({ host, worktree });
      if (n === loads.current) setLoaded({ key, list });
    } catch (err) {
      const old = host !== 'local' && /route .* not found/i.test((err as Error).message ?? '');
      const error = old ? 'Strado on this machine is too old for this. Update it first.' : say(err);
      if (n === loads.current) setLoaded((was) => (quiet && was ? was : { key, error, offline: errorCode(err) === 'CLOUD_UNREACHABLE' }));
    }
  }, [host, worktree]);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  useEffect(() => {
    // An unsaved form stays open, for the machine it was opened on.
    if (!dirty.current) setView(null);
    setSaid({}); setStatus('');
    void load();
    return () => { loads.current++; };
  }, [load]);

  /** What happened, next to each agent it happened in. */
  const report = (from: SkillWhere, name: string, change: McpChange, done: string) => {
    if (whereKey(from) !== current.current) return;
    setSaid((was) => ({ ...was, [`yours:${name}`]: Object.fromEntries(change.results.flatMap((r) => (r.error || r.note ? [[r.agent, { text: (r.error ?? r.note)!, bad: !r.ok }]] : []))) }));
    setStatus(change.results.every((r) => r.ok) ? done : `${name}: not everything worked.`);
    void latestLoad.current(true);
  };
  const act = async (name: string, ids: McpAgentId[], run: () => Promise<McpChange>, done: string) => {
    const from = where;
    const mine = ids.map((id) => `${key}\n${name}\n${id}`);
    setBusy((b) => [...b, ...mine]);
    setSaid((was) => ({ ...was, [`yours:${name}`]: {} }));
    let change: McpChange;
    try { change = await run(); } catch (err) { const error = say(err); change = { results: ids.map((agent) => ({ agent, ok: false, error })) }; }
    setBusy((b) => b.filter((x) => !mine.includes(x)));
    report(from, name, change, done);
  };

  const back = useRef<string | null>(null);
  const show = (list: McpList, edit?: View['edit']) => { dirty.current = false; setStatus(''); setView({ n: ++views.current, where, list, edit }); };
  const close = (to: string) => { back.current = to; dirty.current = false; setView(null); };
  useLayoutEffect(() => {
    if (view || back.current === null) return;
    const row = [...root.current!.querySelectorAll<HTMLElement>('[data-mcp]')].find((el) => el.dataset.mcp === back.current);
    back.current = null;
    (row?.querySelector<HTMLElement>('[data-more]') ?? root.current!.querySelector<HTMLElement>('[data-add-mcp]') ?? root.current)?.focus();
  }, [view]);

  if (view) {
    return (
      <McpForm key={view.n} agents={view.list.agents} servers={view.list.servers} edit={view.edit} where={view.where} moved={view.where.host !== host}
        onDirty={(d) => { dirty.current = d; }} onBack={() => close(view.edit?.server.id ?? '')}
        onDone={({ name, results }) => { close(`yours:${name}`); report(view.where, name, { results }, view.edit ? `Saved ${name}.` : `Added ${name}.`); }} />
    );
  }
  const ready = loaded?.key === key ? loaded : null;
  const list = ready && 'list' in ready ? ready.list : null;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = list?.servers.filter((s) => { const text = `${s.name} ${mcpSource(s)} ${s.agents.map((a) => (a.settings ? mcpSummary(a.settings) : '')).join(' ')}`.toLowerCase(); return words.every((w) => text.includes(w)); }) ?? [];
  const broken = list?.agents.filter((a) => a.problem) ?? [];
  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-4 focus:outline-none">
      <p role="status" className={status ? 'text-xs text-zinc-300' : 'sr-only'}>{status}</p>
      {!ready ? <p role="status" className="text-sm text-zinc-500">Loading servers…</p> : 'error' in ready ? (
        <Note tone={ready.offline ? 'warn' : 'bad'} alert>
          <p>{ready.offline ? 'This machine is offline. Its servers show up here when it’s back.' : `Couldn’t load the servers. ${ready.error}`}</p>
          <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Retry</button>
        </Note>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input type="search" aria-label="Search servers" placeholder="Search servers…" value={search} onChange={(e) => setSearch(e.target.value)} className={`${FIELD} flex-1 basis-40`} />
            <button type="button" data-add-mcp onClick={() => show(ready.list)} className={PRIMARY}>Add server</button>
          </div>
          {broken.map((a) => (
            <Note key={a.id} tone="warn">
              <p>{a.label}’s servers can’t be shown or changed. {a.problem}</p>
              <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Check again</button>
            </Note>
          ))}
          {ready.list.problems.length > 0 && <Note tone="warn">{ready.list.problems.map((p) => <p key={p}>{p}</p>)}</Note>}
          {!ready.list.servers.some((s) => s.source === 'yours') && !words.length && (
            <Note><p className="font-medium text-zinc-100">You haven’t added any servers yet.</p><p>A server gives your agents new tools, like reading your tickets or searching your docs. The service’s own instructions tell you what to put in.</p></Note>
          )}
          {shown.length ? (
            <ul aria-label="MCP servers" className="flex min-w-0 flex-col gap-2">
              {shown.map((s) => (
                <McpRow key={s.id} server={s} agents={ready.list.agents} said={said[s.id] ?? {}} busy={(id) => busy.includes(`${key}\n${s.name}\n${id}`)} onEdit={(from) => show(ready.list, { server: s, from })}
                  onSwitch={(id, on, from) => void act(s.name, [id], () => mcpApi.use(s.name, id, on, from, host), `${s.name} is ${on ? 'on' : 'off'} in ${ready.list.agents.find((a) => a.id === id)?.label}.`)}
                  onRemove={(ids) => void act(s.name, ids, () => mcpApi.remove(s.name, ids, host), `Removed ${s.name}.`)} />
              ))}
            </ul>
          ) : <p role="status" className="text-sm text-zinc-500">No servers match “{search.trim()}”.</p>}
          <div className="flex flex-col gap-1 text-xs text-zinc-500">
            <p>New agent tabs use these settings right away. In tabs already open, restart Claude and Codex, and type /reload in Pi. OpenCode 2 picks changes up by itself.</p>
            <p>A remote server may ask you to sign in, once in each agent. Connectors from your claude.ai account and servers added by OpenCode plugins or Pi extensions aren’t listed here.</p>
          </div>
        </>
      )}
    </div>
  );
}
