import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { skillsApi, type Skill, type SkillAgent, type SkillAgentId } from '../../../apiSkills';
import { AgentIcon } from '../AgentIcon';
import { Ask, BackButton, CopyButton, H3, Note, PRIMARY, RING, SECONDARY, SkillSwitch } from './SkillBits';
import { agentsWith, andList, draftKey, errorCode, say, skillDrafts, sourceText, useSkillEscape, type SkillWhere } from './skillUi';

type File = { base: string; rev: string; files: string[] };

export function SkillView({ skill, agents, where, moved, created, onChanged, onRemoved, onBack, onDirty }: {
  skill: Skill;
  agents: SkillAgent[];
  /** Where it was opened from; stays so when the pickers above change. */
  where: SkillWhere;
  /** The pickers now show another machine or project. */
  moved: boolean;
  created?: boolean;
  /** Its new self, under the id it had; `reload`: others may have changed with it. */
  onChanged: (id: string, skill: Skill, reload: boolean) => void;
  onRemoved: (skill: Skill, backup: string) => void;
  onBack: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  /** What the person had typed when they took the file's newer text. */
  const [mine, setMine] = useState<string | null>(null);
  const [ask, setAsk] = useState<'leave' | 'remove' | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [useError, setUseError] = useState<{ agent: SkillAgentId; text: string } | null>(null);
  // One change at a time: a switch can move the folder a save is writing to.
  const [busy, setBusy] = useState<'save' | 'remove' | 'reload' | SkillAgentId | null>(null);

  // `mine` counts: leaving now would lose it just the same.
  const dirty = !!file && (text !== file.base || mine !== null);
  const latest = useRef({ skill, onChanged, changes: 0 });
  latest.current.skill = skill;
  latest.current.onChanged = onChanged;

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { onDirty(dirty); }, [dirty]);
  useEffect(() => {
    if (!file) return;
    const key = draftKey(where, skill.id);
    if (dirty) skillDrafts.set(key, { text: mine ?? text, rev: file.rev });
    else skillDrafts.delete(key);
  }, [file, text, mine, dirty, skill.id]);

  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = useCallback(async () => {
    setLoadError(null);
    const { skill: { id }, changes } = latest.current;
    try {
      const d = await skillsApi.read(id, where);
      if (!live.current) return;
      const draft = skillDrafts.get(draftKey(where, id));
      setFile({ base: d.text, rev: draft?.rev ?? d.rev, files: d.files });
      setText(draft?.text ?? d.text);
      setConflict(!!draft && draft.rev !== d.rev);
      // A switch flipped while this was read knows better.
      if (latest.current.changes === changes) latest.current.onChanged(id, d.skill, false);
    } catch (err) {
      if (live.current) setLoadError(say(err));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!file || busy) return;
    const sent = text;
    setBusy('save'); setSaveError(null); setSaved(false);
    try {
      const d = await skillsApi.save(skill.id, { text: sent, rev: file.rev }, where);
      latest.current.changes++;
      setFile({ base: d.text, rev: d.rev, files: d.files });
      setText((now) => (now === sent ? d.text : now));
      setConflict(false); setMine(null); setSaved(true);
      // Settings closed meanwhile: the effect that clears it is gone.
      if (!live.current && skillDrafts.get(draftKey(where, skill.id))?.text === sent) skillDrafts.delete(draftKey(where, skill.id));
      onChanged(skill.id, d.skill, true);
    } catch (err) {
      if (errorCode(err) === 'CONFLICT') setConflict(true);
      else setSaveError(say(err));
    } finally {
      setBusy(null);
    }
  };
  const reload = async () => {
    if (busy) return;
    setBusy('reload'); setSaveError(null);
    try {
      const d = await skillsApi.read(skill.id, where);
      if (!live.current) return;
      setMine(text === d.text ? null : text);
      setFile({ base: d.text, rev: d.rev, files: d.files });
      setText(d.text);
      setConflict(false);
      onChanged(skill.id, d.skill, false);
      editor.current?.focus();
    } catch (err) {
      setSaveError(say(err));
    } finally {
      setBusy(null);
    }
  };
  const flip = async (agent: SkillAgentId, on: boolean) => {
    if (busy) return;
    setBusy(agent); setUseError(null);
    try {
      const { skill: next } = await skillsApi.use(skill.id, agent, on, where);
      latest.current.changes++;
      const [from, to] = [draftKey(where, skill.id), draftKey(where, next.id)];
      const draft = skillDrafts.get(from);
      if (draft && from !== to) { skillDrafts.delete(from); skillDrafts.set(to, draft); }
      onChanged(skill.id, next, true);
    } catch (err) {
      setUseError({ agent, text: say(err) });
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    if (busy) return;
    setBusy('remove'); setRemoveError(null);
    try {
      const { backup } = await skillsApi.remove(skill.id, where);
      skillDrafts.delete(draftKey(where, skill.id));
      onRemoved(skill, backup);
    } catch (err) {
      setRemoveError(say(err));
      setBusy(null);
    }
  };

  const leave = () => { if (dirty) setAsk('leave'); else onBack(); };
  const keep = () => {
    if (busy === 'remove') return;
    refocus.current = ask === 'remove' ? removeButton : editor;
    setAsk(null); setRemoveError(null);
  };
  // The Remove button is back only once this has rendered.
  const refocus = useRef<RefObject<HTMLElement> | null>(null);
  useEffect(() => { if (!ask) { refocus.current?.current?.focus(); refocus.current = null; } }, [ask]);
  useSkillEscape(root, () => (ask ? keep() : leave()));

  const losing = agentsWith(skill, agents).map((a) => a.label);
  const uses = agents.flatMap((a) => { const use = skill.agents.find((u) => u.id === a.id); return use ? [{ ...a, use }] : []; });
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-6">
      <BackButton onClick={leave}>All skills</BackButton>
      {ask === 'leave' && (
        <Ask title="You have unsaved changes." no="Keep editing" yes="Discard changes" onNo={keep}
          onYes={() => { skillDrafts.delete(draftKey(where, skill.id)); onBack(); }}>
          <p>Leaving now loses what you typed in SKILL.md.</p>
        </Ask>
      )}
      {moved && <Note tone="warn">This skill is from the machine or project you had open before. Your changes still go there.</Note>}
      {created && <p role="status" className="text-xs text-zinc-400">Skill created.</p>}

      <header className="min-w-0">
        <h3 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold text-zinc-100 focus:outline-none">{skill.name}</h3>
        <p className="text-xs text-zinc-500">{sourceText(skill)}</p>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm text-zinc-300">{skill.description || 'No description.'}</p>
      </header>
      {skill.problem && <Note tone="warn">{skill.problem}</Note>}
      {!skill.editable && <Note>{skill.locked ?? 'This one can’t be changed here.'}</Note>}

      <section aria-labelledby={`${ids}-agents`}>
        <h4 id={`${ids}-agents`} className={H3}>Agents</h4>
        <div className="mt-2 flex flex-col divide-y divide-zinc-800 rounded-lg border border-zinc-800">
          {uses.map(({ id, label, installed, use }) => (
            <div key={id} role="group" aria-label={label} className="flex min-w-0 items-start gap-3 px-4 py-3">
              <AgentIcon id={id} />
              <div className="min-w-0 flex-1 text-xs text-zinc-500">
                <p className={`text-sm ${installed ? 'text-zinc-200' : 'text-zinc-500'}`}>{label}</p>
                {!installed ? <p>Not installed</p> : !use.on ? <p>Off</p> : use.invoke ? (
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    Type <code className="min-w-0 break-all rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-200">{use.invoke}</code>
                    <CopyButton text={use.invoke} label={`Copy ${use.invoke} for ${label}`} />
                  </p>
                ) : <p>Uses it by itself when a task calls for it</p>}
                {installed && use.fixed && <p id={`${ids}-${id}`} className="mt-1 break-words text-zinc-400">{use.fixed}</p>}
                {useError?.agent === id && <div className="mt-2"><Note tone="bad" alert>{useError.text}</Note></div>}
              </div>
              {installed && (
                <SkillSwitch label={`Use in ${label}`} checked={use.on} disabled={!!use.fixed} busy={busy !== null}
                  describedBy={use.fixed ? `${ids}-${id}` : undefined} onChange={(on) => void flip(id, on)} />
              )}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby={`${ids}-text`} className="min-w-0">
        <h4 id={`${ids}-text`} className={H3}>Instructions</h4>
        <p className="mb-2 mt-1 text-xs text-zinc-500">SKILL.md is what the agent reads. The lines between --- at the top hold its name and when to use it.</p>
        {loadError ? (
          <Note tone="bad" alert>
            <p>Couldn’t open it. {loadError}</p>
            <button type="button" onClick={() => void load()} className={`${SECONDARY} mt-2`}>Retry</button>
          </Note>
        ) : !file ? <p className="text-xs text-zinc-500">Loading…</p> : (
          <div className="flex min-w-0 flex-col gap-2">
            {conflict && (
              <Note tone="warn" alert>
                <p>This file changed since you opened it, so your text isn’t saved. It is still here.</p>
                <button type="button" onClick={() => void reload()} className={`${SECONDARY} mt-2`}>Reload the file</button>
              </Note>
            )}
            {mine !== null && (
              <Note tone="warn">
                <p>This is the file as it is now. Your own text is set aside.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => { setText(mine); setMine(null); editor.current?.focus(); }} className={SECONDARY}>Put my text back</button>
                  <button type="button" onClick={() => { setMine(null); editor.current?.focus(); }} className={SECONDARY}>Drop my text</button>
                </div>
              </Note>
            )}
            <textarea ref={editor} aria-label="SKILL.md" value={text} readOnly={!skill.editable} spellCheck={false} rows={16}
              onChange={(e) => { if (skill.editable) { setText(e.target.value); setSaved(false); } }}
              className="w-full min-w-0 resize-y rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-200 focus:border-zinc-500 focus:outline-none" />
            {skill.editable && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={text === file.base} aria-disabled={busy !== null || conflict || undefined} onClick={() => { if (!conflict) void save(); }}
                  className={`${PRIMARY} aria-disabled:opacity-40`}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
                <span role="status" className="text-xs text-zinc-500">{saved && !dirty ? 'Saved' : dirty ? 'Unsaved changes' : ''}</span>
              </div>
            )}
            {saveError && <Note tone="bad" alert>{saveError}</Note>}
          </div>
        )}
      </section>

      <section aria-labelledby={`${ids}-files`} className="min-w-0">
        <h4 id={`${ids}-files`} className={H3}>Folder</h4>
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <code className="min-w-0 break-all font-mono text-zinc-300">{skill.dir}</code>
          <CopyButton text={skill.dir} label="Copy folder path" />
        </div>
        {file && file.files.length > 0 && (
          <ul aria-label="Files" tabIndex={0} className={`mt-2 max-h-48 overflow-y-auto rounded-md border border-zinc-800 px-3 py-2 font-mono text-xs text-zinc-400 ${RING}`}>
            {file.files.map((f) => <li key={f} className="break-all">{f}</li>)}
          </ul>
        )}
      </section>

      {skill.editable && (ask === 'remove' ? (
        <Ask title={`Remove ${skill.name}?`} no="Keep it" yes={busy === 'remove' ? 'Removing…' : 'Remove'} busy={busy !== null} error={removeError} onNo={keep} onYes={() => void remove()}>
          <p>{losing.length ? `${andList(losing)} will no longer have it.` : 'No agent uses it now.'} A backup copy is kept, and you’ll see where.</p>
        </Ask>
      ) : (
        <button ref={removeButton} type="button" onClick={() => setAsk('remove')}
          className={`self-start rounded-md border border-red-500/50 px-3 py-1.5 text-xs text-zinc-300 hover:bg-red-500/10 ${RING}`}>Remove skill</button>
      ))}
    </div>
  );
}
