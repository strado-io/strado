import { memo, useDeferredValue, useMemo } from 'react';
import type { Skill, SkillAgent, SkillAgentId, SkillsList } from '../../../apiSkills';
import { AgentFilter, AgentSwitches, Empty, Fold, HEAD, LIST, Toolbar } from './AgentBits';
import { Note, RING, SECONDARY } from './SkillBits';
import { draftKey, isOwn, skillDrafts, SOURCES, sourceText, type SkillWhere } from './skillUi';

/** `others`: what came with plugins is unfolded. */
export type SkillFilters = { text: string; agent: string; others: boolean };
export const NO_FILTERS: SkillFilters = { text: '', agent: '', others: false };
export type Flip = (skill: Skill, agent: SkillAgentId, on: boolean) => void;

const Row = memo(function Row({ skill, agents, unsaved, busy, error, onOpen, onFlip }: {
  skill: Skill; agents: SkillAgent[]; unsaved: boolean; busy?: string; error?: string; onOpen: (s: Skill) => void; onFlip: Flip;
}) {
  return (
    // Rows out of view cost no layout, which is what keeps a list of hundreds quick to filter.
    <li style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 60px' }} className="flex min-w-0 flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-4">
      <button type="button" data-skill={skill.id} onClick={() => onOpen(skill)} className={`group min-w-0 flex-1 rounded-md px-1 text-left ${RING}`}>
        <span className="block truncate text-sm font-medium text-zinc-200 group-hover:text-zinc-50 group-hover:underline group-hover:underline-offset-4" data-testid="skill-name">{skill.name}</span>
        <span className="block truncate text-xs text-zinc-500">{skill.source === 'personal' ? '' : `${sourceText(skill)}. `}{skill.description || 'No description'}</span>
        {skill.problem && <span className="mt-0.5 block text-xs text-amber-600">{skill.problem}</span>}
        {unsaved && <span className="mt-0.5 block text-xs text-sky-500">Unsaved changes</span>}
      </button>
      <AgentSwitches name={skill.name} onFlip={(id, on) => onFlip(skill, id, on)}
        slots={agents.map((a) => { const u = skill.agents.find((x) => x.id === a.id); return u ? { id: a.id, on: u.on, fixed: u.fixed, busy: busy === a.id } : null; })}>
        {error && <p role="alert" className="max-w-64 break-words text-xs text-red-500 sm:text-right">{error}</p>}
      </AgentSwitches>
    </li>
  );
});

export function SkillBrowser({ list, where, filters, busy, failed, onFilters, onOpen, onNew, onFlip }: {
  list: SkillsList; where: SkillWhere; filters: SkillFilters; busy: Record<string, string>; failed: Record<string, string>;
  onFilters: (f: SkillFilters) => void; onOpen: (s: Skill) => void; onNew: () => void; onFlip: Flip;
}) {
  const installed = useMemo(() => list.agents.filter((a) => a.installed), [list.agents]);
  const entries = useMemo(() => {
    const rank = new Map(SOURCES.map((s, i) => [s.id, i]));
    return list.skills
      .map((skill) => ({ skill, find: `${skill.name}\n${skill.description}\n${skill.from ?? ''}`.toLowerCase() }))
      .sort((a, b) => rank.get(a.skill.source)! - rank.get(b.skill.source)! || a.skill.name.localeCompare(b.skill.name));
  }, [list.skills]);
  const has = (s: Skill, agent: string) => s.agents.some((u) => u.id === agent && u.on);
  // Picked on another machine and not here: no filter, rather than an empty list.
  const agent = installed.some((a) => a.id === filters.agent) ? filters.agent : '';

  const text = useDeferredValue(filters.text);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter((e) => words.every((w) => e.find.includes(w)) && (!agent || has(e.skill, agent)));
  const own = shown.filter((e) => isOwn(e.skill));
  const others = shown.filter((e) => !isOwn(e.skill));

  if (installed.length === 0 && list.skills.length === 0) {
    return <Note>No coding agents are installed on this machine. Any one of these can use skills: {list.agents.map((a) => a.label).join(', ')}.</Note>;
  }
  const rows = (items: typeof shown) => (
    <ul className={LIST}>
      {items.map(({ skill: s }) => <Row key={s.id} skill={s} agents={installed} unsaved={skillDrafts.has(draftKey(where, s.id))} busy={busy[s.id]} error={failed[s.id]} onOpen={onOpen} onFlip={onFlip} />)}
    </ul>
  );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Toolbar
        filter={<AgentFilter value={agent} onChange={(id) => onFilters({ ...filters, agent: id })} agents={installed.map((a) => ({ ...a, count: list.skills.filter((s) => has(s, a.id)).length }))} />}
        search={{ label: 'Search skills', value: filters.text, onChange: (v) => onFilters({ ...filters, text: v }) }}
        add={installed.length ? { label: 'Add skill', onClick: onNew } : undefined} />
      {(words.length > 0 || agent) && shown.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          <p role="status">No skills match.</p>
          <button type="button" onClick={() => onFilters(NO_FILTERS)} className={SECONDARY}>Show all</button>
        </div>
      )}
      {!list.skills.some(isOwn) && !words.length && !agent && (
        <Empty title="Teach your agents how you like things done">
          A skill is a short set of instructions. Your agents follow it whenever that kind of work comes up.
        </Empty>
      )}
      {own.length > 0 && <section aria-label="Yours" className="min-w-0"><h3 className={`${HEAD} mb-1`}>Yours</h3>{rows(own)}</section>}
      <Fold label="Came with plugins and agents" count={others.length} open={words.length > 0 || (!!agent && !own.length)} state={[filters.others, (others) => onFilters({ ...filters, others })]}>{rows(others)}</Fold>
    </div>
  );
}
