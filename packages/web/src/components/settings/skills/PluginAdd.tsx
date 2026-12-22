import { useEffect, useRef, useState } from 'react';
import { extrasApi, type CatalogPlugin, type PluginCatalog, type SkillAgentId } from '../../../apiSkills';
import { AgentIcon } from '../AgentIcon';
import { AGENTS, agentLabel, LIST } from './AgentBits';
import { Ask, BackButton, FIELD, Note, PRIMARY, RING, SECONDARY } from './SkillBits';
import { say, useSkillEscape } from './skillUi';

/** Find a plugin for one agent and install it. */
export function PluginAdd({ host, first, onBack, onInstalled }: { host: string; first: SkillAgentId; onBack: () => void; onInstalled: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [agent, setAgent] = useState<SkillAgentId>(first);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<{ agent: SkillAgentId; catalog?: PluginCatalog; error?: string } | null>(null);
  const [asking, setAsking] = useState<{ ref: string; name: string; from?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [again, setAgain] = useState(0);

  useEffect(() => { root.current?.focus(); }, []);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      extrasApi.catalog(agent, search.trim(), host).then((catalog) => { if (live) setFound({ agent, catalog }); }, (err: unknown) => { if (live) setFound({ agent, error: say(err) }); });
    }, search ? 250 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [agent, search, host, again]);
  useSkillEscape(root, () => { if (busy) return; if (asking) setAsking(null); else onBack(); });

  const install = async () => {
    if (!asking || busy) return;
    setBusy(asking.ref); setError(null); setDone(null);
    try {
      const { results } = await extrasApi.addPlugin({ agent, ref: asking.ref }, host);
      const bad = results.find((r) => !r.ok);
      if (bad) setError(bad.error ?? 'It couldn’t be installed.');
      else {
        setDone([`Installed ${asking.name} in ${agentLabel(agent)}. Open a new ${agentLabel(agent)} tab to use it.`, ...results.flatMap((r) => (r.note ? [r.note] : []))].join(' '));
        setTyped(''); setAgain((n) => n + 1); onInstalled();
      }
    } catch (err) { setError(say(err)); }
    setBusy(null); setAsking(null);
  };
  const ask = (p: { ref: string; name: string; from?: string }) => { setError(null); setDone(null); setAsking(p); };
  const question = asking && (
    <Ask title={`Install ${asking.name}?`} no="Cancel" yes={busy ? 'Installing…' : 'Install'} busy={!!busy} onNo={() => setAsking(null)} onYes={() => void install()}>
      <p>{asking.from ? `It comes from ${asking.from}. ` : ''}A plugin can run commands on your computer, so only install one you trust.</p>
    </Ask>
  );
  const now = found?.agent === agent ? found : null;
  const row = (p: CatalogPlugin) => (
    <li key={p.ref} className="min-w-0 py-2.5">
      <div className="flex min-w-0 items-center gap-4">
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-zinc-200">{p.name}</p><p className="truncate text-xs text-zinc-500" title={p.description}>{p.description || `From ${p.from}`}</p></div>
        {p.installed ? <span className="text-xs text-zinc-500">Installed</span> : <button type="button" aria-label={`Install ${p.name}`} disabled={!!busy} onClick={() => ask({ ref: p.ref, name: p.name, from: p.from })} className={SECONDARY}>Install</button>}
      </div>
      {asking?.ref === p.ref && <div className="mt-2">{question}</div>}
    </li>
  );
  return (
    <div ref={root} tabIndex={-1} className="flex min-w-0 flex-col gap-5 focus:outline-none">
      <BackButton onClick={() => { if (!busy) onBack(); }}>All plugins</BackButton>
      <h3 className="text-lg font-semibold text-zinc-100">Add a plugin</h3>
      <div role="group" aria-label="For which agent" className="flex flex-wrap gap-2">
        {AGENTS.map((a) => (
          <button key={a.id} type="button" aria-pressed={agent === a.id} disabled={!!busy} onClick={() => { setAgent(a.id); setAsking(null); setError(null); setDone(null); }}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${RING} ${agent === a.id ? 'border-sky-500 bg-sky-500/10 text-zinc-100' : 'border-zinc-700 text-zinc-400 hover:border-zinc-500'}`}>
            <AgentIcon id={a.id} />{a.label}
          </button>
        ))}
      </div>
      {done && <div role="status"><Note>{done}</Note></div>}
      {error && <Note tone="bad" alert>{error}</Note>}
      {!now ? <p role="status" className="text-sm text-zinc-500">Looking for plugins…</p> : now.error ? (
        <Note tone="bad" alert><p>{now.error}</p><button type="button" onClick={() => { setFound(null); setAgain((n) => n + 1); }} className={`${SECONDARY} mt-2`}>Retry</button></Note>
      ) : (
        <>
          {now.catalog!.free !== undefined && (
            <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) ask({ ref: typed.trim(), name: typed.trim() }); }} className="flex min-w-0 flex-col gap-2">
              <label className="text-sm text-zinc-200" htmlFor="plugin-ref">Package name or address</label>
              <p className="text-xs text-zinc-500">{agentLabel(agent)} has no list to pick from. The plugin’s own page tells you what to put here.</p>
              <div className="flex gap-2">
                <input id="plugin-ref" value={typed} placeholder={now.catalog!.free} autoCapitalize="off" autoComplete="off" spellCheck={false} onChange={(e) => { setTyped(e.target.value); setAsking(null); }} className={`${FIELD} font-mono`} />
                <button type="submit" disabled={!typed.trim() || !!busy} className={PRIMARY}>Install</button>
              </div>
              {asking && question}
            </form>
          )}
          {(now.catalog!.plugins.length > 0 || search || now.catalog!.free === undefined) && (
            <div className="min-w-0">
              <input type="search" aria-label="Search plugins" placeholder="Search plugins" value={search} onChange={(e) => setSearch(e.target.value)} className={FIELD} />
              {now.catalog!.plugins.length ? <ul className={`mt-2 ${LIST}`}>{now.catalog!.plugins.map(row)}</ul> : <p role="status" className="mt-3 text-sm text-zinc-400">{search ? `No plugins match “${search}”.` : 'No plugins to show.'}</p>}
              {now.catalog!.total > now.catalog!.plugins.length && <p className="mt-2 text-xs text-zinc-500">{(now.catalog!.total - now.catalog!.plugins.length).toLocaleString('en')} more. Search to find them.</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
