import { useEffect, useRef, useState } from 'react';
import { AgentIcon } from '../AgentIcon';
import { api, type AgentMode, type LaunchFlags } from '../../../api';

/** `skip`: the agent's own flag for never asking before it acts. Pi has none: it runs commands without asking. */
const AGENTS: { id: AgentMode; label: string; skip?: string; example: string }[] = [
  { id: 'claude', label: 'Claude', skip: '--dangerously-skip-permissions', example: '--model opus' },
  { id: 'codex', label: 'Codex', skip: '--dangerously-bypass-approvals-and-sandbox', example: '--search' },
  { id: 'opencode', label: 'OpenCode', skip: '--auto', example: '--log-level debug' },
  { id: 'pi', label: 'Pi', example: '--thinking high' },
  { id: 'antigravity', label: 'Antigravity', skip: '--dangerously-skip-permissions', example: '--effort high' },
];

const words = (text: string) => text.split(' ').filter(Boolean);
const has = (text: string, flag: string) => words(text).includes(flag);
const toggled = (text: string, flag: string, on: boolean) =>
  on ? [text.trim(), flag].filter(Boolean).join(' ') : words(text).filter((w) => w !== flag).join(' ');

/** Settings → Coding agents: the flags each agent's tabs start with. */
export function LaunchFlagsCard({ host }: { host: string }) {
  const [saved, setSaved] = useState<LaunchFlags | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let live = true;
    setSaved(null);
    setFailed(null);
    api.agentConfig.launchFlags(host)
      .then(({ flags }) => { if (live) setSaved(flags); })
      .catch((err: unknown) => { if (live) setFailed(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [host, again]);

  return (
    <section aria-labelledby="launch-flags" className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <div>
        <h3 id="launch-flags" className="text-sm font-medium text-zinc-100">Launch flags</h3>
        <p className="mt-1 text-xs text-zinc-500">
          Added when you open a new tab for that agent. Tabs already open keep what they started with, and agents that other agents start don’t get them.
        </p>
      </div>
      {failed && (
        <div role="alert" className="flex items-center gap-3 text-xs text-amber-300">
          <span className="min-w-0 break-words">{failed}</span>
          <button type="button" onClick={() => setAgain((n) => n + 1)} className="shrink-0 rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800">Retry</button>
        </div>
      )}
      {!saved && !failed && <p className="text-xs text-zinc-500">Loading…</p>}
      {saved && AGENTS.filter((a) => a.id in saved /* a runner older than Antigravity tabs has no flags for it */).map((a) => <FlagsRow key={`${host}:${a.id}`} agent={a} host={host} saved={saved[a.id]} />)}
    </section>
  );
}

function FlagsRow({ agent, host, saved: initial }: { agent: (typeof AGENTS)[number]; host: string; saved: string }) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const save = async (next: string) => {
    if (busy) return;
    setBusy(true);
    setDone(false);
    setError(null);
    try {
      const { flags } = await api.agentConfig.setLaunchFlags(agent.id, next, host);
      if (!live.current) return;
      setSaved(flags[agent.id]);
      setText(flags[agent.id]);
      setDone(true);
    } catch (err) {
      if (live.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const changed = text.trim() !== saved;
  const id = `launch-flags-${agent.id}`;
  return (
    <form className="flex flex-col gap-2 border-t border-zinc-800 pt-3" onSubmit={(e) => { e.preventDefault(); if (changed) void save(text); }}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="flex w-32 shrink-0 items-center gap-2 text-sm text-zinc-300"><AgentIcon id={agent.id} />{agent.label}</label>
        <input id={id} value={text} disabled={busy} placeholder={`For example ${agent.example}`} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => { setText(e.target.value); setDone(false); setError(null); }}
          className="min-w-0 flex-1 basis-48 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none" />
        <button type="submit" disabled={!changed || busy} aria-label={`Save ${agent.label} flags`}
          className="shrink-0 rounded border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40">
          {busy ? 'Saving…' : done && !changed ? 'Saved' : 'Save'}
        </button>
      </div>
      {agent.skip ? (
        <label className="flex items-start gap-2 text-xs text-zinc-400 sm:pl-[8.5rem]">
          <input type="checkbox" className="mt-0.5" checked={has(text, agent.skip)} disabled={busy}
            onChange={(e) => void save(toggled(text, agent.skip!, e.target.checked))} />
          <span>
            Never ask before acting
            {has(text, agent.skip) && <span className="mt-0.5 block text-amber-300">{agent.label} can run any command and change any file it can reach without asking you.</span>}
          </span>
        </label>
      ) : <p className="text-xs text-zinc-500 sm:pl-[8.5rem]">{agent.label} doesn’t ask before running commands, so there is nothing to turn off.</p>}
      {error && <p id={`${id}-error`} role="alert" className="break-words text-xs text-red-300 sm:pl-[8.5rem]">{error}</p>}
    </form>
  );
}
