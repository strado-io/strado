import { useEffect, useId, useRef, useState } from 'react';
import { mcpApi, type McpAgentUse, type McpAgentId, type McpAgent, type McpResult, type McpServer } from '../../../apiMcp';
import { useOpenForm } from '../../../lib/openForm';
import { AgentIcon } from '../AgentIcon';
import { AgentPick } from './AgentBits';
import { POPULAR, type PopularMcp } from './mcpPopular';
import { Ask, BackButton, FIELD, Note, PRIMARY, SECONDARY, RING } from './SkillBits';
import { andList, say, useSkillEscape, type SkillWhere } from './skillUi';
import { draftOf, draftProblem, emptyDraft, field, mcpNameProblem, pair, readPasted, settingsOf, splitCommand, words, type Field, type McpDraft, type NamedField, type Pasted } from './mcpDraft';

const LABEL = 'text-sm text-zinc-200';
const HELP = 'mb-1.5 text-xs text-zinc-500';
const SMALL = `shrink-0 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 ${RING}`;
const KINDS = [{ id: 'local' as const, label: 'On this machine' }, { id: 'remote' as const, label: 'Remote' }];

/** One value. A hidden one stays as it is until the person asks to replace it. */
function ValueInput({ value, label, secret, placeholder, onChange }: { value: Field; label: string; secret?: boolean; placeholder?: string; onChange: (f: Field) => void }) {
  const was = useRef(value.hidden ? value : null);
  const input = useRef<HTMLInputElement>(null);
  const replace = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (moved.current) { moved.current = false; (value.hidden ? replace.current : input.current)?.focus(); } }, [value.hidden]);
  if (value.hidden) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-md border border-dashed border-zinc-700 px-2.5 py-1.5 font-mono text-xs text-zinc-400" title="Left as is">{value.shown}</span>
        <button ref={replace} type="button" aria-label={`Replace ${label}`} onClick={() => { moved.current = true; onChange(field()); }} className={SMALL}>Replace</button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <input ref={input} aria-label={label} type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'} autoCapitalize="off" spellCheck={false} value={value.text} placeholder={placeholder}
        onChange={(e) => onChange({ ...value, text: e.target.value })} className={`${FIELD} font-mono`} />
      {was.current && <button type="button" aria-label={`Leave ${label} as is`} onClick={() => { moved.current = true; onChange(was.current!); }} className={SMALL}>Leave as is</button>}
    </div>
  );
}

function Names({ title, help, what, all, onChange }: { title: string; help: string; what: string; all: NamedField[]; onChange: (all: NamedField[]) => void }) {
  const set = (p: NamedField, patch: Partial<NamedField>) => onChange(all.map((x) => (x.key === p.key ? { ...x, ...patch } : x)));
  return (
    <fieldset className="min-w-0">
      <legend className={LABEL}>{title}</legend>
      <p className={HELP}>{help}</p>
      <div className="flex flex-col gap-2">
        {all.map((p, n) => (
          <div key={p.key} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-zinc-800 p-2 sm:flex-row sm:border-0 sm:p-0">
            <input aria-label={`${what} ${n + 1} name`} value={p.name} placeholder={what === 'Header' ? 'Authorization' : 'API_KEY'} autoComplete="off" autoCapitalize="off" spellCheck={false}
              onChange={(e) => set(p, { name: e.target.value })} className={`${FIELD} font-mono sm:w-52 sm:shrink-0`} />
            <ValueInput value={p.value} label={`${p.name || `${what} ${n + 1}`} value`} secret onChange={(value) => set(p, { value })} />
            <button type="button" aria-label={`Remove ${p.name || `${what.toLowerCase()} ${n + 1}`}`} onClick={() => onChange(all.filter((x) => x.key !== p.key))} className={`${SMALL} self-start sm:self-auto`}>Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => onChange([...all, pair()])} className={`${SMALL} self-start`}>Add {what.toLowerCase()}</button>
      </div>
    </fieldset>
  );
}

function Paste({ onPick, onCancel }: { onPick: (p: Pasted) => void; onCancel: () => void }) {
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [several, setSeveral] = useState<Pasted[]>([]);
  // What was pasted can hold secrets, so it isn't kept once it is read.
  const pick = (p: Pasted) => { setText(''); setSeveral([]); setError(null); onPick(p); };
  const read = () => {
    const found = readPasted(text);
    if (typeof found === 'string') { setError(found); return; }
    if (found.length === 1) pick(found[0]!); else { setSeveral(found); setError(null); }
  };
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-zinc-800 p-3">
      <label htmlFor={id} className={LABEL}>Paste the settings from the server’s instructions</label>
      <p className="text-xs text-zinc-500">Usually a block that starts with “mcpServers”. You can check it before it’s added.</p>
      <textarea id={id} rows={6} autoFocus value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setError(null); setSeveral([]); }}
        placeholder={'{\n  "mcpServers": {\n    "docs": { "command": "npx", "args": ["-y", "docs-mcp"] }\n  }\n}'} className={`${FIELD} resize-y font-mono text-xs`} />
      {error && <Note tone="bad" alert>{error}</Note>}
      {several.length > 0 && (
        <div role="group" aria-label="Choose a server" className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
          <span>It has {several.length} servers. Add one at a time:</span>
          {several.map((p) => <button key={p.name} type="button" onClick={() => pick(p)} className={SMALL}>{p.name}</button>)}
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={!text.trim()} onClick={read} className={PRIMARY}>Next</button>
        <button type="button" onClick={onCancel} className={SECONDARY}>Cancel</button>
      </div>
    </div>
  );
}

const typed = (f: Field) => (f.keep !== undefined && (f.hidden || f.text === f.shown) ? f.shown! : f.text ? '(typed, not shown)' : '');

export type McpFormDone = { name: string; results: McpResult[] };
/** `edit`: the copy to change. Without it: a new server. */
export function McpForm({ agents, servers, edit, where, moved, onDone, onBack, onDirty }: {
  agents: McpAgent[]; servers: McpServer[]; edit?: { server: McpServer; from: McpAgentId }; where: SkillWhere; moved: boolean;
  onDone: (done: McpFormDone) => void; onBack: () => void; onDirty: (dirty: boolean) => void;
}) {
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const failed = useRef<HTMLDivElement>(null);
  const installed = agents.filter((a) => a.installed);
  const label = (id: McpAgentId) => agents.find((a) => a.id === id)?.label ?? id;

  // The copies an edit goes to: the one opened and those equal to it; the others only if asked.
  const copies = edit ? edit.server.agents.filter((u): u is McpAgentUse & { rev: string } => !!u.rev && !u.fixed) : [];
  const opened = edit?.server.agents.find((u) => u.id === edit.from);
  const alike = copies.filter((u) => u.id === edit?.from || (!opened?.different && !u.different));
  const others = copies.filter((u) => !alike.includes(u));

  const [start] = useState<McpDraft>(() => (opened?.settings ? draftOf(edit!.server.name, opened.settings) : emptyDraft(installed.filter((a) => !a.problem).map((a) => a.id))));
  const [d, setD] = useState(start);
  const [also, setAlso] = useState<McpAgentId[]>([]);
  const [left, setLeft] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<McpResult[]>([]);
  const [note, setNote] = useState<string | null>(null);
  // Adding starts with how; a popular one is then only a question of which agents.
  const [step, setStep] = useState<'choose' | 'paste' | 'form'>(edit ? 'form' : 'choose');
  const [popular, setPopular] = useState<PopularMcp | null>(null);
  const change = (next: (was: McpDraft) => McpDraft) => { setD(next); setError(null); setResults([]); };
  const set = (patch: Partial<McpDraft>) => change((was) => ({ ...was, ...patch }));

  const taken = servers.filter((s) => s.source === 'yours' || s.source === 'strado').map((s) => s.name);
  const nameWrong = edit ? null : mcpNameProblem(d.name.trim(), taken);
  const dirty = d !== start || also.length > 0;
  const blocked = busy ? 'it is being saved' : draftProblem(splitCommand(d), taken, !edit);

  useEffect(() => { (first.current ?? root.current)?.focus(); }, [step]);
  useEffect(() => { onDirty(dirty || busy); }, [dirty, busy]);
  useEffect(() => { if (error || results.length) failed.current?.focus(); }, [error, results]);

  const submit = async () => {
    if (blocked) return;
    const ready = splitCommand(d);
    setD(ready); setBusy(true); setError(null); setResults([]);
    try {
      const settings = settingsOf(ready);
      const saved = edit
        ? await mcpApi.edit(edit.server.name, { from: edit.from, settings, agents: [...alike, ...others.filter((u) => also.includes(u.id))].map(({ id, rev }) => ({ id, rev })) }, where.host)
        : await mcpApi.create({ name: ready.name.trim(), settings, agents: ready.agents }, where.host);
      // Saved nowhere: stay, with the reasons. Saved somewhere: the list shows which agents are left out.
      if (saved.results.some((r) => r.ok)) { onDone({ name: edit?.server.name ?? ready.name.trim(), results: saved.results }); return; }
      setResults(saved.results);
    } catch (err) { setError(say(err)); }
    setBusy(false);
  };
  const again = () => { setD(start); setPopular(null); setNote(null); setLeft(false); setError(null); setResults([]); setStep('choose'); };
  const leave = () => {
    if (busy) return;
    if (step === 'paste' || popular) again();
    else if (dirty) setAsking(true);
    else if (step === 'form' && !edit) again();
    else onBack();
  };
  const keep = () => { setAsking(false); (first.current ?? root.current)?.focus(); };
  useSkillEscape(root, () => (asking ? keep() : leave()));

  // Readable by agents, so typed text that could be a secret is only ever said to be there.
  const lines = (what: 'env' | 'headers') => ({
    name: what === 'env' ? 'Environment variables' : 'Headers',
    value: d[what].map((p) => `${p.name}: ${p.value.hidden ? p.value.shown : p.value.text ? '(typed, not shown)' : '(empty)'}`).join(', '),
    set: (v: string) => {
      const next = [...d[what]];
      for (const line of v.split('\n')) {
        const m = /^\s*([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
        if (!m) continue;
        const n = next.findIndex((p) => p.name === m[1]);
        if (n < 0) next.push(pair(m[1], m[2])); else next[n] = { ...next[n]!, value: field(m[2]) };
      }
      set({ [what]: next });
    },
  });
  const title = edit ? `Edit ${edit.server.name}` : 'Add MCP server';
  useOpenForm({
    title, action: edit ? 'Save' : 'Add', busy, error: error ?? (results.map((r) => `${label(r.agent)}: ${r.error}`).join(' ') || null), blocked, submit: () => void submit(), cancel: () => { if (!busy) onBack(); },
    fields: [
      ...(edit ? [] : [{ name: 'Name', value: d.name, set: (name: string) => set({ name: name.trim() }) }]),
      { name: 'Runs', value: KINDS.find((k) => k.id === d.kind)!.label, options: KINDS.map((k) => k.label), set: (v) => set({ kind: KINDS.find((k) => k.label === v)!.id }) },
      ...(d.kind === 'local' ? [
        { name: 'Command', value: typed(d.command), set: (v: string) => change((was) => splitCommand({ ...was, command: field(v) })) },
        { name: 'Arguments', value: d.args.map(typed).join(' '), set: (v: string) => set({ args: words(v).map(field) }) },
        lines('env'),
      ] : [{ name: 'Address', value: typed(d.url), set: (v: string) => set({ url: field(v) }) }, lines('headers')]),
      ...(edit ? [] : [{ name: 'Agents', value: d.agents.map(label).join(', '), options: installed.map((a) => a.label), many: true,
        set: (v: string) => { const names = v.split(', '); set({ agents: installed.filter((a) => names.includes(a.label)).map((a) => a.id) }); } }]),
    ],
  });

  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-5 focus:outline-none">
      <BackButton onClick={leave}>{edit || step === 'choose' ? 'All servers' : 'Back'}</BackButton>
      <div>
        <h3 className="break-words text-lg font-semibold text-zinc-100">{popular ? `Add ${popular.title}` : title}</h3>
        <p className="text-xs text-zinc-500">{edit ? `Changes apply in ${andList(alike.map((u) => label(u.id)))}.` : popular ? `${popular.about}.${popular.signIn ? ' Each agent asks you to sign in the first time it uses it.' : ''}` : step === 'choose' ? 'Pick an app, or set up another server yourself.' : 'Set it up once, and choose which agents get it.'}</p>
      </div>
      {moved && <Note tone="warn">This one is for the machine you had open before. It will be saved there.</Note>}
      {step === 'choose' && (
        <>
          <ul aria-label="Popular servers" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {POPULAR.map((p) => {
              const added = taken.includes(p.name);
              return (
                <li key={p.name} className="min-w-0">
                  <button type="button" disabled={added} onClick={() => { set({ ...p.draft(), name: p.name }); setPopular(p); setStep('form'); }}
                    className={`flex h-full w-full min-w-0 flex-col rounded-lg border border-zinc-800 px-3 py-2.5 text-left hover:border-zinc-600 hover:bg-zinc-900 disabled:opacity-50 disabled:hover:border-zinc-800 disabled:hover:bg-transparent ${RING}`}>
                    <span className="text-sm font-medium text-zinc-100">{p.title}</span>
                    <span className="text-xs text-zinc-500">{added ? 'Already added' : p.about}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setStep('paste')} className={SECONDARY}>Paste settings</button>
            <button type="button" onClick={() => setStep('form')} className={SECONDARY}>Fill it in yourself</button>
          </div>
        </>
      )}
      {step === 'paste' && <Paste onCancel={again} onPick={(p) => {
        set({ ...p.draft, ...(p.name ? { name: p.name } : {}) }); setLeft(true); setStep('form');
        setNote(p.left.length ? `Not filled in, since it differs between agents: ${p.left.join(', ')}.` : null);
      }} />}
      {note && <Note>{note}</Note>}
      {step === 'form' && <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
          {!popular && <>
          {!edit && (
            <div>
              <label htmlFor={`${ids}-name`} className={LABEL}>Name</label>
              <p id={`${ids}-name-help`} className={left && nameWrong ? 'mb-1.5 text-xs text-amber-600' : HELP}>{(left && nameWrong) || 'A short name, like github or docs.'}</p>
              <input ref={first} id={`${ids}-name`} value={d.name} placeholder="docs" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${ids}-name-help`} aria-invalid={left && !!nameWrong}
                onChange={(e) => { setLeft(false); set({ name: e.target.value }); }} onBlur={() => setLeft(true)} className={`${FIELD} font-mono`} />
            </div>
          )}
          <fieldset className="min-w-0">
            <legend className={LABEL}>Where it runs</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
              {KINDS.map((k) => (
                <label key={k.id} className="flex items-center gap-2 text-sm text-zinc-300">
                  <input type="radio" name={`${ids}-kind`} checked={d.kind === k.id} onChange={() => set({ kind: k.id })} className="accent-sky-500" />{k.label}
                </label>
              ))}
            </div>
          </fieldset>
          {d.kind === 'local' ? (
            <>
              <div onBlur={() => { const next = splitCommand(d); if (next !== d) set(next); }}>
                <p className={LABEL}>Command</p>
                <p className={HELP}>The program that starts it. Paste a whole line and the rest becomes arguments.</p>
                <ValueInput value={d.command} label="Command" placeholder="npx" onChange={(command) => set({ command })} />
              </div>
              <fieldset className="min-w-0">
                <legend className={LABEL}>Arguments</legend>
                <p className={HELP}>What comes after the command, one per box.</p>
                <div className="flex flex-col gap-2">
                  {d.args.map((a, n) => (
                    <div key={a.key} className="flex min-w-0 items-center gap-2">
                      <ValueInput value={a} label={`Argument ${n + 1}`} onChange={(next) => set({ args: d.args.map((x) => (x === a ? { ...next, key: a.key } : x)) })} />
                      <button type="button" aria-label={`Remove argument ${n + 1}`} onClick={() => set({ args: d.args.filter((x) => x !== a) })} className={SMALL}>Remove</button>
                    </div>
                  ))}
                  <button type="button" onClick={() => set({ args: [...d.args, field()] })} className={`${SMALL} self-start`}>Add argument</button>
                </div>
              </fieldset>
              <Names title="Environment variables" what="Variable" help={'Often an API key. Write ${NAME} to read one from your own environment instead of saving it here.'} all={d.env} onChange={(env) => set({ env })} />
              {d.cwd && (
                <div>
                  <p className={LABEL}>Folder it starts in</p>
                  <div className="mt-1.5 flex min-w-0 items-center gap-2">
                    <ValueInput value={d.cwd} label="Folder it starts in" onChange={(cwd) => set({ cwd })} />
                    <button type="button" aria-label="Remove folder" onClick={() => set({ cwd: undefined })} className={SMALL}>Remove</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <p className={LABEL}>Address</p>
                <p className={HELP}>From the service’s instructions. If it asks you to sign in, you do that in each agent afterwards.{d.transport === 'sse' ? ' This one uses the older SSE connection.' : ''}</p>
                <ValueInput value={d.url} label="Address" placeholder="https://mcp.example.com/mcp" onChange={(url) => set({ url })} />
              </div>
              <Names title="Headers" what="Header" help={'Only if the service gave you a key to send. Write ${NAME} to read it from your own environment.'} all={d.headers} onChange={(headers) => set({ headers })} />
            </>
          )}
          </>}
          {edit ? others.length > 0 && (
            <fieldset className="min-w-0">
              <legend className={LABEL}>Different settings</legend>
              <p className={HELP}>These agents have their own settings for it, which stay as they are unless you tick them.</p>
              {others.map((u) => (
                <label key={u.id} className="flex items-center gap-2 text-sm text-zinc-300">
                  <input type="checkbox" checked={also.includes(u.id)} onChange={(e) => setAlso(e.target.checked ? [...also, u.id] : also.filter((x) => x !== u.id))} className="accent-sky-500" /><AgentIcon id={u.id} />Use these settings in {label(u.id)} too
                </label>
              ))}
            </fieldset>
          ) : (
            <AgentPick agents={installed} picked={d.agents} onChange={(agents) => set({ agents })} />
          )}
          {(error || results.length > 0) && (
            <div ref={failed} tabIndex={-1} className="focus:outline-none">
              <Note tone="bad" alert>{error ?? <ul className="flex flex-col gap-1">{results.map((r) => <li key={r.agent}><span className="font-medium">{label(r.agent)}:</span> {r.error}</li>)}</ul>}</Note>
            </div>
          )}
          {asking ? (
            <Ask title={edit ? 'Discard your changes?' : 'Discard this server?'} no="Keep editing" yes="Discard" onNo={keep} onYes={onBack}><p>What you typed will be lost.</p></Ask>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={!!blocked || (!!edit && !dirty)} className={PRIMARY}>{busy ? 'Saving…' : edit ? 'Save' : 'Add'}</button>
              <button type="button" onClick={leave} className={SECONDARY}>Cancel</button>
              {blocked && !busy && dirty && <span className="text-xs text-zinc-500">Not ready yet: {blocked}</span>}
            </div>
          )}
        </fieldset>
      </form>}
    </div>
  );
}
