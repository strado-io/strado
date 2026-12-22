import { memo, useDeferredValue, useMemo } from 'react';
import type { Skill, SkillAgent, SkillsList } from '../../../apiSkills';
import { AgentIcons } from '../AgentIcon';
import { FIELD, H3, Note, RING, SECONDARY } from './SkillBits';
import { agentsWith, draftKey, isOwn, skillDrafts, SOURCES, sourceText, type SkillWhere } from './skillUi';

export type SkillFilters = { text: string; agent: string; source: string };
export const NO_FILTERS: SkillFilters = { text: '', agent: '', source: '' };

const Row = memo(function Row({ skill, agents, unsaved, onOpen }: { skill: Skill; agents: SkillAgent[]; unsaved: boolean; onOpen: (s: Skill) => void }) {
  return (
    // Rows out of view cost no layout, which is what keeps a list of hundreds quick to filter.
    <li style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 60px' }}>
      <button type="button" data-skill={skill.id} onClick={() => onOpen(skill)}
        className={`flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left hover:bg-zinc-900 sm:flex-row sm:items-center sm:gap-4 ${RING} focus-visible:-outline-offset-2`}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-zinc-200" data-testid="skill-name">{skill.name}</span>
          <span className="block truncate text-xs text-zinc-500">{skill.description || 'No description'}</span>
          {skill.problem && <span className="mt-0.5 block text-xs text-amber-600">{skill.problem}</span>}
          {unsaved && <span className="mt-0.5 block text-xs text-sky-500">Unsaved changes</span>}
        </span>
        <span className="min-w-0 shrink-0 text-xs sm:w-44 sm:text-right">
          <span className="block truncate text-zinc-400">{sourceText(skill)}</span>
          {agents.length ? <AgentIcons agents={agents} className="mt-1 sm:justify-end" /> : <span className="block truncate text-zinc-500">No agent uses it</span>}
        </span>
      </button>
    </li>
  );
});

export function SkillBrowser({ list, where, filters, onFilters, onOpen, onNew }: {
  list: SkillsList; where: SkillWhere; filters: SkillFilters; onFilters: (f: SkillFilters) => void; onOpen: (s: Skill) => void; onNew: () => void;
}) {
  const installed = useMemo(() => list.agents.filter((a) => a.installed), [list]);
  const entries = useMemo(() => {
    const rank = new Map(SOURCES.map((s, i) => [s.id, i]));
    return list.skills
      .map((skill) => ({ skill, find: `${skill.name}\n${skill.description}`.toLowerCase(), agents: agentsWith(skill, list.agents) }))
      .sort((a, b) => rank.get(a.skill.source)! - rank.get(b.skill.source)! || a.skill.name.localeCompare(b.skill.name));
  }, [list]);
  const has = (s: Skill, agent: string) => s.agents.some((u) => u.id === agent && u.on);
  const sources = SOURCES.map((s) => ({ ...s, count: list.skills.filter((k) => k.source === s.id).length })).filter((s) => s.count > 0);
  // Picked on another machine and not here: no filter, rather than an empty list with a blank menu.
  const agent = installed.some((a) => a.id === filters.agent) ? filters.agent : '';
  const source = sources.some((s) => s.id === filters.source) ? filters.source : '';

  const text = useDeferredValue(filters.text);
  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((e) => words.every((w) => e.find.includes(w)) && (!agent || has(e.skill, agent)) && (!source || e.skill.source === source));
  }, [entries, text, agent, source]);

  const total = list.skills.length;
  const groups = [
    { title: 'Yours', help: null, items: shown.filter((e) => isOwn(e.skill)) },
    { title: 'From plugins and agents', help: 'These come with something else, so they can’t be changed here.', items: shown.filter((e) => !isOwn(e.skill)) },
  ].filter((g) => g.items.length > 0);

  if (installed.length === 0 && total === 0) {
    return <Note>No coding agents are installed on this machine. Any one of these can use skills: {list.agents.map((a) => a.label).join(', ')}.</Note>;
  }
  const newButton = installed.length > 0 && <button type="button" data-new-skill onClick={onNew} className={`${SECONDARY} shrink-0`}>New skill</button>;
  if (total === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-zinc-800 px-4 py-5">
        <p className="text-sm text-zinc-300">No skills yet. Write down how you like something done, and your agents can follow it whenever it comes up.</p>
        {newButton}
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search skills" placeholder="Search skills…" value={filters.text} onChange={(e) => onFilters({ ...filters, text: e.target.value })} className={`${FIELD} flex-1 basis-48`} />
        <select aria-label="Agent" value={agent} onChange={(e) => onFilters({ ...filters, agent: e.target.value })} className={`${FIELD} sm:w-40`}>
          <option value="">Any agent</option>
          {installed.map((a) => <option key={a.id} value={a.id}>{a.label} ({list.skills.filter((s) => has(s, a.id)).length})</option>)}
        </select>
        <select aria-label="Source" value={source} onChange={(e) => onFilters({ ...filters, source: e.target.value })} className={`${FIELD} sm:w-36`}>
          <option value="">Any source</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.count})</option>)}
        </select>
        {newButton}
      </div>
      <p role="status" className="text-xs text-zinc-500">{shown.length === total ? '' : `${shown.length} of `}{total} {total === 1 ? 'skill' : 'skills'}</p>
      {groups.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          <p>No skills match.</p>
          <button type="button" onClick={() => onFilters(NO_FILTERS)} className={SECONDARY}>Clear filters</button>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="min-w-0">
          <h3 className={H3}>{g.title} <span className="font-normal">({g.items.length})</span></h3>
          {g.help && <p className="mt-1 text-xs text-zinc-500">{g.help}</p>}
          <ul className="mt-2 flex flex-col divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800">
            {g.items.map((e) => <Row key={e.skill.id} skill={e.skill} agents={e.agents} unsaved={skillDrafts.has(draftKey(where, e.skill.id))} onOpen={onOpen} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
