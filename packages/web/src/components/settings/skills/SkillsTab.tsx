import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { skillsApi, type Skill, type SkillAgent, type SkillAgentId, type SkillsList } from '../../../apiSkills';
import { CopyButton, Note, RING, SECONDARY } from './SkillBits';
import { NO_FILTERS, SkillBrowser, type SkillFilters } from './SkillBrowser';
import { SkillForm } from './SkillForm';
import { SkillView } from './SkillView';
import { draftKey, errorCode, say, skillDrafts, whereKey, type SkillWhere } from './skillUi';

export type SkillsTabProps = { host: string; worktree?: string };

type Loaded = { key: string; list: SkillsList } | { key: string; error: string; offline: boolean };
/** What is on screen instead of the list. It keeps the machine and project it was opened from. */
type View = { n: number; where: SkillWhere; agents: SkillAgent[] } & ({ kind: 'skill'; skill: Skill; created?: boolean } | { kind: 'new'; skills: Skill[] });

export function SkillsTab({ host, worktree }: SkillsTabProps) {
  const where: SkillWhere = { host, worktree };
  const key = whereKey(where);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [filters, setFilters] = useState<SkillFilters>(NO_FILTERS);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<{ name: string; backup: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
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
      const list = await skillsApi.list({ host, worktree });
      if (n === loads.current) setLoaded({ key, list });
    } catch (err) {
      // A quiet one failing leaves the list as it was.
      if (n === loads.current) setLoaded((was) => (quiet && was ? was : { key, error: say(err), offline: errorCode(err) === 'CLOUD_UNREACHABLE' }));
    }
  }, [host, worktree]);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  useEffect(() => {
    // Unsaved work stays open, on the machine it belongs to.
    if (!dirty.current) setView(null);
    setRemoved(null); setFailed({});
    void load();
    return () => { loads.current++; };
  }, [load]);

  const show = (v: View) => { dirty.current = false; setRemoved(null); setView(v); };
  const onDirty = useCallback((d: boolean) => { dirty.current = d; }, []);

  // Where the keyboard goes once the list is back.
  const back = useRef<'new' | 'notice' | { id: string } | null>(null);
  const close = (n: number, to: NonNullable<typeof back.current>) => {
    if (views.current !== n) return;
    back.current = to;
    dirty.current = false;
    setView(null);
  };
  useLayoutEffect(() => {
    const to = back.current;
    if (view || !to) return;
    back.current = null;
    const row = typeof to === 'object' ? [...root.current!.querySelectorAll<HTMLElement>('[data-skill]')].find((el) => el.dataset.skill === to.id) : null;
    const target = to === 'notice' ? notice.current : row ?? root.current!.querySelector<HTMLElement>('[data-add]') ?? root.current;
    target?.focus();
  }, [view]);

  /** A change made in `from`: shown at once, then read again since other skills can change with it. */
  const edit = (from: SkillWhere, change: (skills: Skill[]) => Skill[], reload: boolean) => {
    if (whereKey(from) !== current.current) return;
    setLoaded((was) => (was && 'list' in was && was.key === whereKey(from) ? { ...was, list: { ...was.list, skills: change(was.list.skills) } } : was));
    if (reload) void latestLoad.current(true);
  };

  const list = loaded?.key === key && 'list' in loaded ? loaded.list : null;
  const openSkill = useCallback((skill: Skill) => {
    if (list) show({ n: ++views.current, kind: 'skill', where: { host, worktree }, agents: list.agents, skill });
  }, [list, host, worktree]);

  const flip = async (skill: Skill, agent: SkillAgentId, on: boolean) => {
    if (busy[skill.id]) return;
    const from: SkillWhere = { host, worktree };
    setBusy((b) => ({ ...b, [skill.id]: agent }));
    setFailed(({ [skill.id]: _, ...rest }) => rest);
    try {
      const { skill: next } = await skillsApi.use(skill.id, agent, on, from);
      const draft = skillDrafts.get(draftKey(from, skill.id));
      if (draft && next.id !== skill.id) { skillDrafts.delete(draftKey(from, skill.id)); skillDrafts.set(draftKey(from, next.id), draft); }
      edit(from, (all) => all.map((s) => (s.id === skill.id ? next : s)), true);
    } catch (err) {
      if (whereKey(from) === current.current) setFailed((f) => ({ ...f, [skill.id]: say(err) }));
    } finally {
      setBusy(({ [skill.id]: _, ...rest }) => rest);
    }
  };

  if (view) {
    const shared = { key: view.n, where: view.where, agents: view.agents, moved: whereKey(view.where) !== key, onDirty };
    return (
      <div ref={root} className="min-w-0">
        {view.kind === 'new' ? (
          <SkillForm {...shared} key={view.n} skills={view.skills} onBack={() => close(view.n, 'new')}
            onCreated={(skill) => {
              edit(view.where, (all) => [...all.filter((s) => s.id !== skill.id), skill], true);
              if (views.current === view.n) show({ n: ++views.current, kind: 'skill', where: view.where, agents: view.agents, skill, created: true });
            }} />
        ) : (
          <SkillView {...shared} key={view.n} skill={view.skill} created={view.created} onBack={() => close(view.n, { id: view.skill.id })}
            onChanged={(id, skill, reload) => {
              setView((v) => (v?.kind === 'skill' && v.n === view.n ? { ...v, skill } : v));
              edit(view.where, (all) => all.map((s) => (s.id === id ? skill : s)), reload);
            }}
            onRemoved={(skill, backup) => {
              edit(view.where, (all) => all.filter((s) => s.id !== skill.id), true);
              setRemoved({ name: skill.name, backup });
              close(view.n, 'notice');
            }} />
        )}
      </div>
    );
  }
  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-4 focus:outline-none">
      {removed && (
        <div ref={notice} tabIndex={-1} className={`rounded-md ${RING}`}>
          <Note>
            <p className="font-medium text-zinc-100">Removed {removed.name}.</p>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
              <span>Backup:</span><code className="min-w-0 break-all font-mono">{removed.backup}</code>
              <CopyButton text={removed.backup} label="Copy backup path" />
              <button type="button" onClick={() => { back.current = null; setRemoved(null); root.current?.focus(); }} className={SECONDARY}>Dismiss</button>
            </div>
          </Note>
        </div>
      )}
      {loaded?.key !== key ? <p role="status" className="text-sm text-zinc-500">Loading skills…</p> : 'error' in loaded ? (
        <Note tone={loaded.offline ? 'warn' : 'bad'} alert>
          <p>{loaded.offline ? 'This machine is offline. Its skills show up here when it’s back.' : `Couldn’t load the skills. ${loaded.error}`}</p>
          <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Retry</button>
        </Note>
      ) : (
        <SkillBrowser list={loaded.list} where={where} filters={filters} onFilters={setFilters} onOpen={openSkill} busy={busy} failed={failed} onFlip={(s, a, on) => void flip(s, a, on)}
          onNew={() => show({ n: ++views.current, kind: 'new', where, agents: loaded.list.agents, skills: loaded.list.skills })} />
      )}
    </div>
  );
}
