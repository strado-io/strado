import { useEffect, useId, useRef, useState } from 'react';
import { extrasApi, type AgentHook, type ExtraResult, type HookMoment, type HookTools, type SkillAgentId } from '../../../apiSkills';
import { AGENTS, agentLabel, AgentPick } from './AgentBits';
import { MOMENTS, MomentIcon, RECIPES, TOOLS, usesTools } from './hookMoments';
import { BackButton, FIELD, Note, PRIMARY, RING, SECONDARY } from './SkillBits';
import { say, useSkillEscape } from './skillUi';

const tile = (on: boolean) => `rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-40 ${RING} ${on ? 'border-sky-500 bg-sky-500/10' : 'border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900'}`;

/** `edit`: the same hook in each agent that has it. Without it: a new one, at `moment` if that is known. */
export function HookForm({ moments, moment: at, edit, host, onDone, onBack }: {
  moments: Partial<Record<HookMoment, SkillAgentId[]>>; moment?: HookMoment; edit?: AgentHook[]; host: string;
  onDone: (results: ExtraResult[]) => void; onBack: () => void;
}) {
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const was = edit?.[0];
  const [moment, setMoment] = useState<HookMoment>(was?.moment ?? at ?? 'finish');
  const [recipe, setRecipe] = useState<string | null>(was ? 'own' : null);
  const [command, setCommand] = useState(was?.command ?? '');
  const [tools, setTools] = useState<HookTools>(was?.tools ?? 'any');
  const [left, setLeft] = useState<SkillAgentId[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recipes = RECIPES.filter((r) => r.at.includes(moment));
  const chosen = recipes.find((r) => r.id === recipe);
  const able = AGENTS.filter((a) => moments[moment]?.includes(a.id) && (!chosen?.agents || chosen.agents.includes(a.id)));
  // All that can, unless the person took one out.
  const agents = able.map((a) => a.id).filter((id) => !left.includes(id));
  const ready = !!command.trim() && (!!edit || agents.length > 0);

  useEffect(() => { root.current?.focus(); }, []);
  useEffect(() => { if (recipe === 'own') box.current?.focus(); }, [recipe]);
  useSkillEscape(root, () => { if (!busy) onBack(); });

  const goTo = (m: HookMoment) => { setMoment(m); setError(null); if (recipe !== 'own') { setRecipe(null); setCommand(''); } };
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(null);
    const only = usesTools(moment) ? { tools } : {};
    try {
      const results = edit
        ? (await Promise.all(edit.map((h) => extrasApi.editHook(h.id, { command: command.trim(), ...only }, host).catch((err: unknown) => ({ results: [{ agent: h.agent, ok: false, error: say(err) }] }))))).flatMap((c) => c.results)
        : (await extrasApi.addHook({ moment, command: command.trim(), agents, ...only }, host)).results;
      if (results.some((r) => r.ok)) { onDone(results); return; }
      setError(results.map((r) => `${agentLabel(r.agent)}: ${r.error}`).join(' '));
    } catch (err) { setError(say(err)); }
    setBusy(false);
  };

  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-6 focus:outline-none">
      <BackButton onClick={onBack}>All hooks</BackButton>
      <h3 className="text-lg font-semibold text-zinc-100">{edit ? 'Change this hook' : 'Add a hook'}</h3>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
          {!edit && (
            <fieldset className="min-w-0">
              <legend className="text-sm text-zinc-200">When should it run?</legend>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {MOMENTS.filter((m) => moments[m.id]?.length).map((m) => (
                  <button key={m.id} type="button" aria-pressed={moment === m.id} onClick={() => goTo(m.id)} className={`${tile(moment === m.id)} flex items-center gap-2.5 text-sm text-zinc-200`}>
                    <MomentIcon id={m.id} className={moment === m.id ? 'text-sky-500' : 'text-zinc-500'} />{m.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {!edit && (
            <fieldset className="min-w-0">
              <legend className="text-sm text-zinc-200">What should happen?</legend>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {recipes.map((r) => (
                  <button key={r.id} type="button" aria-pressed={recipe === r.id} onClick={() => { setRecipe(r.id); setCommand(r.command); setTools(r.tools ?? 'any'); setError(null); }} className={tile(recipe === r.id)}>
                    <span className="block text-sm font-medium text-zinc-100">{r.title}</span><span className="block text-xs text-zinc-500">{r.about}</span>
                  </button>
                ))}
                <button type="button" aria-pressed={recipe === 'own'} onClick={() => { if (recipe !== 'own') { setRecipe('own'); setCommand(''); setTools('any'); } }} className={tile(recipe === 'own')}>
                  <span className="block text-sm font-medium text-zinc-100">Run my own command</span><span className="block text-xs text-zinc-500">Anything you can type in a terminal</span>
                </button>
              </div>
            </fieldset>
          )}
          {recipe === 'own' && (
            <div>
              <label htmlFor={`${ids}-command`} className="text-sm text-zinc-200">Command</label>
              <textarea ref={box} id={`${ids}-command`} rows={2} value={command} spellCheck={false} autoCapitalize="off" placeholder="npm test" onChange={(e) => { setCommand(e.target.value); setError(null); }} className={`${FIELD} mt-2 resize-y font-mono`} />
              {usesTools(moment) && (
                <div role="group" aria-label="For which actions" className="mt-3 flex flex-wrap gap-2">
                  {TOOLS.map((t) => <button key={t.id} type="button" aria-pressed={tools === t.id} onClick={() => setTools(t.id)} className={`${tile(tools === t.id)} !py-1.5 text-xs text-zinc-300`}>{t.label}</button>)}
                </div>
              )}
            </div>
          )}
          {!edit && recipe && <AgentPick agents={able} picked={agents} onChange={(ids_) => setLeft(able.map((a) => a.id).filter((id) => !ids_.includes(id)))} />}
          {error && <Note tone="bad" alert>{error}</Note>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={!ready} className={PRIMARY}>{busy ? 'Saving…' : edit ? 'Save' : 'Add hook'}</button>
            <button type="button" onClick={onBack} className={SECONDARY}>Cancel</button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
