import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { extrasApi, type AgentHook, type ExtraChange, type ExtraResult, type ExtrasList, type HookMoment, type SkillAgentId } from '../../../apiSkills';
import { AgentFilter, AGENTS, agentLabel, AgentSwitches, Chevron, Empty, Fold, LIST, Notes, Toolbar } from './AgentBits';
import { HookForm } from './HookForm';
import { MOMENTS, MomentIcon, RECIPES, TOOLS } from './hookMoments';
import { Ask, CopyButton, Note, RING, SECONDARY } from './SkillBits';
import { andList, errorCode, say, shortPath, useSkillEscape, whereKey } from './skillUi';

export type HooksTabProps = { host: string; worktree?: string };

type Loaded = { key: string; list: ExtrasList } | { key: string; error: unknown };

/** Loads the list, says how that went, and hands it to `children` once it is here. `reload` keeps the old one up meanwhile. */
export function Extras({ host, worktree, what, children }: HooksTabProps & { what: 'hooks' | 'plugins'; children: (list: ExtrasList, reload: () => Promise<void>) => ReactNode }) {
  const key = whereKey({ host, worktree });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Only the last load counts, whatever order the answers come in.
  const loads = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const n = ++loads.current;
    if (!quiet) setLoaded(null);
    const next: Loaded = await extrasApi.list({ host, worktree }).then((list) => ({ key, list }), (error: unknown) => ({ key, error }));
    if (n === loads.current) setLoaded((was) => (quiet && was && 'error' in next ? was : next));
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
  return <div key={key} className="flex min-w-0 flex-col gap-6">{children(loaded.list, () => load(true))}</div>;
}

const ownerText = (h: AgentHook) => (h.owner === 'plugin' && h.from ? h.from : { you: 'Yours', project: 'This project', plugin: 'A plugin', strado: 'Strado' }[h.owner]);

/** One line for a command: the one script it runs, else how it starts. */
export function brief(h: AgentHook): string {
  if (h.owner === 'strado') return 'Tells Strado what the agent is doing';
  const ready = RECIPES.find((r) => r.command === h.command);
  if (ready) return ready.title;
  const scripts = new Set([...h.command.matchAll(/[\w.-]+\.(?:mjs|cjs|js|ts|sh|py|rb|ps1|cmd|bat)(?![\w.-])/g)].map((m) => m[0]));
  if (scripts.size === 1) return `Runs ${[...scripts][0]}`;
  // A program's name says more than the folder it is in.
  return h.command.replace(/"[^"]*[\\/]([^"\\/]+)"/g, '$1').replace(/\s+/g, ' ');
}


/** The same command at the same moment, in one agent or several. */
type Row = { key: string; first: AgentHook; hooks: AgentHook[] };
function rowsOf(hooks: AgentHook[]): Row[] {
  const rows = new Map<string, Row>();
  for (const h of hooks) {
    // Two hidden values look the same without being the same, so those stay apart.
    const key = h.editable && !h.masked ? ['mine', h.command, h.tools ?? h.matcher ?? ''].join('\n') : [h.agent, h.owner, h.from ?? '', h.command, h.masked ? h.id : ''].join('\n');
    const row = rows.get(key);
    if (row) row.hooks.push(h); else rows.set(key, { key, first: h, hooks: [h] });
  }
  return [...rows.values()];
}
const each = (values: string[]) => [...new Set(values)];
/** What it is limited to. One copy without a limit runs it every time. */
function limitOf({ first, hooks }: Row): string {
  if (first.tools) return first.tools === 'any' ? '' : TOOLS.find((t) => t.id === first.tools)!.label;
  return hooks.every((h) => h.matcher) ? `Only for ${each(hooks.map((h) => h.matcher!.replace(/(?<=\w)\|(?=\w)/g, ', '))).join('; ')}` : '';
}

function HookRow({ row, able, busy, error, onFlip, onEdit, onRemove }: {
  row: Row; able: SkillAgentId[]; busy?: SkillAgentId | 'all'; error?: string; onFlip: (id: SkillAgentId, on: boolean) => void; onEdit: () => void; onRemove: () => void;
}) {
  const { first: h, hooks } = row;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const line = brief(h);
  const limit = limitOf(row);
  const waiting = each(hooks.flatMap((x) => (x.waiting ? [x.waiting] : [])));
  const keep = () => { setAsking(false); root.current?.querySelector<HTMLElement>('[data-more]')?.focus(); };
  return (
    <li ref={root} className="min-w-0 py-2.5">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <button type="button" data-more aria-expanded={open} onClick={() => { setOpen(!open); setAsking(false); }} className={`group flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1 text-left text-zinc-500 ${RING}`}>
          <Chevron open={open} />
          <span className="min-w-0">
            <span className="block truncate text-sm text-zinc-200 group-hover:text-zinc-50">{line}</span>
            {(limit || !h.editable) && <span className="block truncate text-xs">{[h.editable ? '' : ownerText(h), limit].filter(Boolean).join('. ')}</span>}
            {waiting.map((w) => <span key={w} className="block text-xs text-amber-600">{w}</span>)}
          </span>
        </button>
        <AgentSwitches name={line} onFlip={(id, on) => { if (!on && hooks.length === 1) { setAsking(true); setOpen(true); } else onFlip(id, on); }}
          slots={AGENTS.map((a) => {
            const on = hooks.some((x) => x.agent === a.id);
            const wait = busy === 'all' || busy === a.id;
            if (h.editable) return on || able.includes(a.id) ? { id: a.id, on, busy: wait } : null;
            return on ? { id: a.id, on, fixed: h.owner === 'strado' ? 'Strado needs this one.' : h.owner === 'plugin' ? 'It comes with a plugin. Turn the plugin off instead.' : 'It’s set up outside this page.' } : null;
          })}>
          {error && <p role="alert" className="max-w-72 break-words text-xs text-red-500 sm:text-right">{error}</p>}
        </AgentSwitches>
      </div>
      {open && (
        <div className="mt-2 flex min-w-0 flex-col gap-3 pl-7 text-xs">
          <div className="flex min-w-0 items-start gap-2">
            <code className="max-h-60 min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-md bg-zinc-900 px-2.5 py-2 font-mono text-zinc-300">{h.command}</code>
            <CopyButton text={h.command} label="Copy command" />
          </div>
          <p className="break-all text-zinc-500">Saved in {each(hooks.map((x) => shortPath(x.file))).join(', ')}</p>
          {h.editable && (asking ? (
            <Removing onEscape={keep}><Ask title="Remove this hook?" no="Keep it" yes="Remove" busy={busy === 'all'} onNo={keep} onYes={onRemove}><p>It stops running in {andList(hooks.map((x) => agentLabel(x.agent)))}.</p></Ask></Removing>
          ) : (
            <div className="flex gap-2">
              {!hooks.some((x) => x.masked) && <button type="button" onClick={onEdit} className={SECONDARY}>Change</button>}
              <button type="button" onClick={() => setAsking(true)} className={SECONDARY}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
/** Closes with Escape instead of Settings. */
export function Removing({ onEscape, children }: { onEscape: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useSkillEscape(root, onEscape);
  return <div ref={root}>{children}</div>;
}

export function HooksTab(props: HooksTabProps) {
  return <Extras {...props} what="hooks">{(list, reload) => <Hooks list={list} reload={reload} host={props.host} />}</Extras>;
}

type View = { moment?: HookMoment; edit?: AgentHook[] };
function Hooks({ list, reload, host }: { list: ExtrasList; reload: () => Promise<void>; host: string }) {
  const { hooks, moments = {} } = list;
  const [only, setOnly] = useState('');
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState<Record<string, SkillAgentId | 'all'>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const canAdd = MOMENTS.some((m) => moments[m.id]?.length);

  const words = (results: ExtraResult[]) => results.flatMap((r) => { const text = r.error ?? r.note; return !text ? [] : [text.includes(agentLabel(r.agent)) ? text : `${agentLabel(r.agent)}: ${text}`]; });
  const act = async (key: string, who: SkillAgentId | 'all', run: () => Promise<ExtraChange[]>) => {
    if (busy[key]) return;
    setBusy((b) => ({ ...b, [key]: who }));
    setFailed(({ [key]: _, ...rest }) => rest);
    try {
      const results = (await run()).flatMap((c) => c.results);
      const bad = results.filter((r) => !r.ok);
      if (bad.length) setFailed((f) => ({ ...f, [key]: words(bad).join(' ') }));
      setSaid(words(results.filter((r) => r.ok)));
    } catch (err) { setFailed((f) => ({ ...f, [key]: say(err) })); }
    await reload();
    setBusy(({ [key]: _, ...rest }) => rest);
  };
  const close = () => { setView(null); requestAnimationFrame(() => (root.current?.querySelector<HTMLElement>('[data-add]') ?? root.current)?.focus()); };

  if (view) return <HookForm moments={moments} moment={view.moment} edit={view.edit} host={host} onBack={close} onDone={(results) => { setSaid(words(results)); close(); void reload(); }} />;

  // What a row says for as long as it is true isn't said here too.
  const news = said.filter((s) => !hooks.some((h) => h.waiting && s === h.waiting));
  const shown = hooks.filter((h) => !only || h.agent === only);
  const rows = (id: string, all: AgentHook[], moment?: HookMoment) => (
    <ul className={LIST}>
      {rowsOf(all).map((row) => {
        const key = `${id}\n${row.key}`;
        return (
          <HookRow key={key} row={row} able={moment ? moments[moment] ?? [] : []} busy={busy[key]} error={failed[key]}
            onEdit={() => setView({ edit: row.hooks })}
            onRemove={() => void act(key, 'all', () => Promise.all(row.hooks.map((h) => extrasApi.removeHook(h.id, host))))}
            onFlip={(agent, on) => void act(key, agent, async () => (on
              ? [await extrasApi.addHook({ moment: moment!, agents: [agent], ...(row.first.tools ? { tools: row.first.tools } : {}), ...(row.first.masked ? { copy: row.first.id } : { command: row.first.command }) }, host)]
              : Promise.all(row.hooks.filter((h) => h.agent === agent).map((h) => extrasApi.removeHook(h.id, host)))))} />
        );
      })}
    </ul>
  );
  // A line down the chat, from its start to its end, with what runs at each point.
  const steps: { id: string; label: string; moment?: HookMoment; hooks: AgentHook[] }[] = MOMENTS
    .map((m) => ({ id: m.id, label: m.label, moment: m.id, hooks: shown.filter((h) => h.moment === m.id) }))
    .filter((s) => s.hooks.length || moments[s.moment]?.some((a) => !only || a === only));
  for (const h of shown) {
    if (h.moment) continue;
    const step = steps.find((s) => s.id === h.when);
    if (step) step.hooks.push(h); else steps.push({ id: h.when, label: h.when, hooks: [h] });
  }
  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-6 focus:outline-none">
      <Toolbar filter={<AgentFilter value={only} onChange={setOnly} agents={AGENTS.map((a) => ({ ...a, count: hooks.filter((h) => h.agent === a.id).length })).filter((a) => a.count || Object.values(moments).some((m) => m.includes(a.id)))} />}
        add={canAdd ? { label: 'Add hook', onClick: () => setView({}) } : undefined} />
      {news.length > 0 && <Note>{news.map((s) => <p key={s}>{s}</p>)}</Note>}
      {!steps.length && <Empty title="Make things happen while an agent works">A hook is a command that runs by itself, like playing a sound when an agent finishes.</Empty>}
      <ol aria-label="A chat, from start to end" className="min-w-0">
        {steps.map((s, n) => {
          const mine = s.hooks.filter((h) => h.owner === 'you');
          const others = s.hooks.filter((h) => h.owner !== 'you');
          return (
            <li key={s.id} className="flex min-w-0 gap-3.5">
              <div aria-hidden className="flex flex-col items-center">
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${mine.length ? 'border-sky-500 text-sky-500' : 'border-zinc-700 text-zinc-500'}`}><MomentIcon id={s.moment ?? 'other'} /></span>
                {n < steps.length - 1 && <span className="w-px flex-1 bg-zinc-800" />}
              </div>
              <section aria-label={s.label} className="min-w-0 flex-1 pb-6">
                <div className="flex h-8 items-center justify-between gap-2">
                  <h3 className={`text-sm font-medium ${s.hooks.length ? 'text-zinc-100' : 'text-zinc-500'}`}>{s.label}</h3>
                  {s.moment && moments[s.moment]?.length ? <button type="button" aria-label={`Add a hook: ${s.label.toLowerCase()}`} title="Add a hook here" onClick={() => setView({ moment: s.moment })} className={`flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100 ${RING}`}>+</button> : null}
                </div>
                {mine.length > 0 && rows(`${s.id}:mine`, mine, s.moment)}
                <Fold label="From plugins and Strado" count={rowsOf(others).length}>{rows(`${s.id}:others`, others, s.moment)}</Fold>
              </section>
            </li>
          );
        })}
      </ol>
      <Notes items={list.problems} />
    </div>
  );
}
