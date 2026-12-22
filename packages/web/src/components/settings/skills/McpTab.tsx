import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mcpApi, type McpAgentId, type McpChange, type McpList, type McpServer } from '../../../apiMcp';
import { AgentFilter, Empty, Fold, HEAD, LIST, Notes, Toolbar } from './AgentBits';
import { McpForm } from './McpForm';
import { McpRow, mcpSource, mcpSummary, type Said } from './McpRow';
import { Note, SECONDARY } from './SkillBits';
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
  const [only, setOnly] = useState('');
  const others = useState(false);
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
    (row?.querySelector<HTMLElement>('[data-more]') ?? root.current!.querySelector<HTMLElement>('[data-add]') ?? root.current)?.focus();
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
  const has = (s: McpServer, id: string) => s.agents.some((u) => u.id === id && u.state === 'on');
  const agent = list?.agents.some((a) => a.id === only && a.installed) ? only : '';
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = list?.servers.filter((s) => { const text = `${s.name} ${mcpSource(s)} ${s.agents.map((a) => (a.settings ? mcpSummary(a.settings) : '')).join(' ')}`.toLowerCase(); return words.every((w) => text.includes(w)) && (!agent || has(s, agent)); }) ?? [];
  const broken = list?.agents.filter((a) => a.problem) ?? [];
  const rows = (title: string, servers: McpServer[]) => servers.length > 0 && ready && 'list' in ready && (
    <section aria-label={title || 'Not yours'} className="min-w-0">
      {title && <h3 className={HEAD}>{title}</h3>}
      <ul className={LIST}>
        {servers.map((s) => (
          <McpRow key={s.id} server={s} agents={ready.list.agents} said={said[s.id] ?? {}} busy={(id) => busy.includes(`${key}\n${s.name}\n${id}`)} onEdit={(from) => show(ready.list, { server: s, from })}
            onSwitch={(id, on, from) => void act(s.name, [id], () => mcpApi.use(s.name, id, on, from, host), `${s.name} is ${on ? 'on' : 'off'} in ${ready.list.agents.find((a) => a.id === id)?.label}.`)}
            onRemove={(ids) => void act(s.name, ids, () => mcpApi.remove(s.name, ids, host), `Removed ${s.name}.`)} />
        ))}
      </ul>
    </section>
  );
  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-6 focus:outline-none">
      <p role="status" className="sr-only">{status}</p>
      {!ready ? <p role="status" className="text-sm text-zinc-500">Loading servers…</p> : 'error' in ready ? (
        <Note tone={ready.offline ? 'warn' : 'bad'} alert>
          <p>{ready.offline ? 'This machine is offline. Its servers show up here when it’s back.' : `Couldn’t load the servers. ${ready.error}`}</p>
          <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Retry</button>
        </Note>
      ) : (
        <>
          <Toolbar
            filter={<AgentFilter value={agent} onChange={setOnly} agents={ready.list.agents.filter((a) => a.installed).map((a) => ({ id: a.id, label: a.label, count: ready.list.servers.filter((s) => has(s, a.id)).length }))} />}
            search={{ label: 'Search servers', value: search, onChange: setSearch }} add={{ label: 'Add server', onClick: () => show(ready.list) }} />
          {broken.map((a) => (
            <Note key={a.id} tone="warn">
              <p>{a.label}’s servers can’t be shown or changed. {a.problem}</p>
              <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Check again</button>
            </Note>
          ))}
          {!ready.list.servers.some((s) => s.source === 'yours') && !words.length && !agent && (
            <Empty title="Connect your agents to the apps you use">
              An MCP server lets an agent work in another app, like reading your tickets or opening your designs.
            </Empty>
          )}
          {shown.length ? <>{rows('Yours', shown.filter((s) => s.source === 'yours'))}
            <Fold label="Came with plugins, projects and Strado" count={shown.filter((s) => s.source !== 'yours').length} state={others} open={words.length > 0 || (!!agent && !shown.some((s) => s.source === 'yours'))}>{rows('', shown.filter((s) => s.source !== 'yours'))}</Fold></>
            : (words.length > 0 || agent) && <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400"><p role="status">No servers match.</p><button type="button" onClick={() => { setSearch(''); setOnly(''); }} className={SECONDARY}>Show all</button></div>}
          <Notes items={[...ready.list.problems,
            'New agent tabs use changes right away. In tabs already open, restart Claude and Codex, and type /reload in Pi. OpenCode 2 picks them up by itself.',
            'A server may ask you to sign in, once in each agent.',
            'Connectors from your claude.ai account, and servers added by OpenCode plugins or Pi extensions, aren’t listed here.']} />
        </>
      )}
    </div>
  );
}
