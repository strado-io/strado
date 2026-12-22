import { useEffect, useId, useRef, useState } from 'react';
import { skillsApi, type Skill, type SkillAgent } from '../../../apiSkills';
import { useOpenForm } from '../../../lib/openForm';
import { AgentIcon } from '../AgentIcon';
import { Ask, BackButton, FIELD, Note, PRIMARY, SECONDARY } from './SkillBits';
import { newSkillDraft, say, useSkillEscape, type NewSkillDraft, type SkillWhere } from './skillUi';

const NAME_MAX = 64;
const WHEN_MAX = 1024;
/** Why a name can't be used, or null. `done`: they left the field, so a trailing hyphen isn't one still being typed. */
export function skillNameProblem(name: string, taken: string[], done = true): string | null {
  if (!name) return null;
  if (!/^[a-z0-9-]+$/.test(name)) return 'Use only lowercase letters, digits and hyphens.';
  if (name.startsWith('-') || name.includes('--') || (done && name.endsWith('-'))) return 'Use a hyphen only between words.';
  if (name.length > NAME_MAX) return `Keep it to ${NAME_MAX} characters.`;
  return taken.includes(name) ? 'You already have a skill with this name.' : null;
}

export function SkillForm({ agents, skills, where, moved, onCreated, onBack, onDirty }: {
  agents: SkillAgent[]; skills: Skill[]; where: SkillWhere; moved: boolean;
  onCreated: (skill: Skill) => void; onBack: () => void; onDirty: (dirty: boolean) => void;
}) {
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const failed = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<NewSkillDraft>(() => newSkillDraft.current ?? { name: '', description: '', instructions: '', agents: null, project: false });
  const [left, setLeft] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<NewSkillDraft>) => { setForm((f) => ({ ...f, ...patch })); setError(null); };

  const installed = agents.filter((a) => a.installed);
  // null: all of them, until the person says otherwise.
  const picked = installed.filter((a) => !form.agents || form.agents.includes(a.id));
  const project = where.worktree?.replace(/\/+$/, '').split('/').pop();
  const places = ['Everywhere', `Only in ${project}`];
  const inProject = !!project && form.project;
  const taken = skills.filter((s) => s.source === (inProject ? 'project' : 'personal')).map((s) => s.name);
  const problem = skillNameProblem(form.name, taken, left);
  const dirty = !!(form.name || form.description || form.instructions);
  const blocked = busy ? 'it is being created'
    : !form.name ? 'it needs a name'
    : skillNameProblem(form.name, taken) ? `the name can’t be used: ${skillNameProblem(form.name, taken)}`
    : !form.description.trim() ? 'it needs when to use it'
    : form.description.length > WHEN_MAX ? `“When to use it” is over ${WHEN_MAX} characters`
    : !form.instructions.trim() ? 'it needs instructions'
    : picked.length === 0 ? 'it needs at least one agent' : null;

  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => { onDirty(dirty || busy); newSkillDraft.current = dirty ? form : null; }, [dirty, busy, form]);
  useEffect(() => { if (error) failed.current?.focus(); }, [error]);

  const submit = async () => {
    if (blocked || asking) return;
    setBusy(true); setError(null);
    try {
      const { skill } = await skillsApi.create({
        name: form.name, description: form.description.trim(), instructions: form.instructions.trim(), agents: picked.map((a) => a.id),
        ...(inProject ? { worktree: where.worktree } : {}),
      }, where.host);
      newSkillDraft.current = null;
      onCreated(skill);
    } catch (err) {
      setError(say(err));
      setBusy(false);
    }
  };
  const leave = () => { if (busy) return; if (dirty) setAsking(true); else onBack(); };
  const keep = () => { setAsking(false); first.current?.focus(); };
  useSkillEscape(root, () => (asking ? keep() : leave()));

  useOpenForm({
    // What was typed comes back with the next New skill, so an agent's cancel asks nothing.
    title: 'New skill', action: 'Create', busy, error, blocked, submit: () => void submit(), cancel: () => { if (!busy) onBack(); },
    fields: [
      { name: 'Name', value: form.name, set: (name) => set({ name: name.trim() }) },
      { name: 'When to use it', value: form.description, set: (description) => set({ description }) },
      { name: 'Instructions', value: form.instructions, set: (instructions) => set({ instructions }) },
      { name: 'Agents', value: picked.map((a) => a.label).join(', '), options: installed.map((a) => a.label), many: true,
        set: (v) => { const names = v.split(', '); set({ agents: installed.filter((a) => names.includes(a.label)).map((a) => a.id) }); } },
      ...(project ? [{ name: 'Where', value: places[inProject ? 1 : 0]!, options: places, set: (v: string) => set({ project: v === places[1] }) }] : []),
    ],
  });

  const label = 'text-sm text-zinc-200';
  const help = 'mb-1.5 text-xs text-zinc-500';
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-5">
      <BackButton onClick={leave}>All skills</BackButton>
      <div>
        <h3 className="text-lg font-semibold text-zinc-100">New skill</h3>
        <p className="text-xs text-zinc-500">Teach your agents how you like something done.</p>
      </div>
      {moved && <Note tone="warn">This one is for the machine or project you had open before. It will be created there.</Note>}
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
          <div>
            <label htmlFor={`${ids}-name`} className={label}>Name</label>
            <p id={`${ids}-name-help`} className={problem ? 'mb-1.5 text-xs text-amber-600' : help}>{problem ?? 'Lowercase letters, digits and hyphens.'}</p>
            <input ref={first} id={`${ids}-name`} value={form.name} placeholder="release-notes" autoComplete="off" autoCapitalize="off" spellCheck={false}
              aria-describedby={`${ids}-name-help`} aria-invalid={!!problem} onChange={(e) => { setLeft(false); set({ name: e.target.value }); }} onBlur={() => setLeft(true)} className={`${FIELD} font-mono`} />
            <span aria-live="polite" className="sr-only">{problem}</span>
          </div>
          <div>
            <label htmlFor={`${ids}-when`} className={label}>When to use it</label>
            <p id={`${ids}-when-help`} className={help}>Agents read this to decide if the skill fits what you asked.</p>
            <textarea id={`${ids}-when`} rows={2} value={form.description} maxLength={WHEN_MAX} aria-describedby={`${ids}-when-help`}
              placeholder="When I ask for release notes or a summary of what changed" onChange={(e) => set({ description: e.target.value })} className={`${FIELD} resize-y`} />
          </div>
          <div>
            <label htmlFor={`${ids}-what`} className={label}>Instructions</label>
            <p id={`${ids}-what-help`} className={help}>What to do, step by step, as you would tell a colleague.</p>
            <textarea id={`${ids}-what`} rows={9} value={form.instructions} aria-describedby={`${ids}-what-help`}
              placeholder={'1. Look at the commits since the last release.\n2. Group them into New, Improved and Fixed.\n3. Write one short line for each, in plain words.'}
              onChange={(e) => set({ instructions: e.target.value })} className={`${FIELD} resize-y`} />
          </div>
          <fieldset className="min-w-0">
            <legend className={label}>Agents</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
              {installed.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-sm text-zinc-300">
                  <input type="checkbox" checked={picked.includes(a)} className="accent-sky-500"
                    onChange={(e) => set({ agents: installed.filter((x) => (x === a ? e.target.checked : picked.includes(x))).map((x) => x.id) })} />
                  <AgentIcon id={a.id} />{a.label}
                </label>
              ))}
            </div>
          </fieldset>
          {project && (
            <div>
              <label htmlFor={`${ids}-where`} className={label}>Where</label>
              <select id={`${ids}-where`} value={inProject ? 'project' : ''} onChange={(e) => set({ project: e.target.value === 'project' })} className={`${FIELD} mt-1.5`}>
                <option value="">{places[0]}</option>
                <option value="project">{places[1]}</option>
              </select>
            </div>
          )}
          {error && <div ref={failed} tabIndex={-1} className="focus:outline-none"><Note tone="bad" alert>{error}</Note></div>}
          {asking ? (
            <Ask title="Discard this skill?" no="Keep editing" yes="Discard changes" onNo={keep} onYes={() => { newSkillDraft.current = null; onBack(); }}>
              <p>What you typed will be lost.</p>
            </Ask>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={!!blocked} className={PRIMARY}>{busy ? 'Creating…' : 'Create'}</button>
              <button type="button" onClick={leave} className={SECONDARY}>Cancel</button>
              {blocked && !busy && dirty && <span className="text-xs text-zinc-500">Not ready yet: {blocked}</span>}
            </div>
          )}
        </fieldset>
      </form>
    </div>
  );
}
