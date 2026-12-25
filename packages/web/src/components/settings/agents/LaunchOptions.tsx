import { useEffect, useRef, useState } from 'react';
import { api, type AgentMode, type LaunchFlags } from '../../../api';
import { FIELD, SECONDARY, SkillSwitch } from '../skills/SkillBits';
import { say } from '../skills/skillUi';

/** `skip`: the agent's own flag for never asking before it acts. Pi has none: it runs commands without asking. */
const AGENTS: Record<AgentMode, { skip?: string; example: string }> = {
  claude: { skip: '--dangerously-skip-permissions', example: '--model opus' },
  codex: { skip: '--dangerously-bypass-approvals-and-sandbox', example: '--search' },
  opencode: { skip: '--auto', example: '--log-level debug' },
  pi: { example: '--thinking high' },
  antigravity: { skip: '--dangerously-skip-permissions', example: '--effort high' },
};

/** One word as the server splits them: a quoted part keeps its spaces. */
const WORD = String.raw`(?:[^\s"'\\]|\\.|"(?:\\.|[^"\\])*"|'[^']*')+`;
const words = (text: string): string[] => text.match(new RegExp(WORD, 'g')) ?? [];
const toggled = (text: string, flag: string, on: boolean) =>
  on ? [text.trim(), flag].filter(Boolean).join(' ') : text.replace(new RegExp(`\\s*(${WORD})`, 'g'), (all, word) => (word === flag ? '' : all)).trim();

/** How it treats commands and file changes, as launched. */
export function asksText(id: AgentMode, flags: string): string {
  const { skip } = AGENTS[id];
  return skip && !words(flags).includes(skip) ? 'Asks before acting' : 'Acts without asking';
}

/** The flags an agent's tabs start with: its never-ask switch, and anything else typed. */
export function LaunchOptions({ id: agent, label, host, saved, onSaved }: { id: AgentMode; label: string; host: string; saved: string; onSaved: (flags: LaunchFlags) => void }) {
  const { skip, example } = AGENTS[agent];
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const save = async (next: string) => {
    if (busy) return;
    setBusy(true); setDone(false); setError(null);
    try {
      const { flags } = await api.agentConfig.setLaunchFlags(agent, next, host);
      if (!live.current) return;
      onSaved(flags);
      setText(flags[agent]);
      setDone(true);
    } catch (err) {
      if (live.current) setError(say(err));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const changed = text.trim() !== saved;
  const never = !!skip && words(text).includes(skip);
  const id = `launch-flags-${agent}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-zinc-200">Act without asking</p>
          <p className={`text-xs ${never ? 'text-amber-500' : 'text-zinc-500'}`}>
            {!skip ? `${label} never asks, so there is nothing to turn off.` : never ? `${label} can run any command and change any file it can reach without asking you.` : `${label} asks you before it runs commands or changes files.`}
          </p>
        </div>
        {skip && <SkillSwitch label={`${label}: act without asking`} checked={never} busy={busy} onChange={(on) => void save(toggled(text, skip, on))} />}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (changed) void save(text); }}>
        <label htmlFor={id} className="text-sm text-zinc-200">Launch flags</label>
        <p id={`${id}-help`} className="text-xs text-zinc-500">Added to new tabs you open. Tabs already open don’t change, and agents started by other agents don’t get them.</p>
        <div className="mt-2 flex items-center gap-2">
          <input id={id} aria-label={`${label} launch flags`} value={text} disabled={busy} placeholder={`For example ${example}`} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            aria-invalid={!!error} aria-describedby={error ? `${id}-error` : `${id}-help`}
            onChange={(e) => { setText(e.target.value); setDone(false); setError(null); }} className={`${FIELD} font-mono text-xs`} />
          {(changed || busy || done) && <button type="submit" disabled={!changed || busy} aria-label={`Save ${label} flags`} className={`${SECONDARY} shrink-0`}>{busy ? 'Saving…' : done && !changed ? 'Saved' : 'Save'}</button>}
        </div>
        {error && <p id={`${id}-error`} role="alert" className="mt-1 break-words text-xs text-red-500">{error}</p>}
      </form>
    </div>
  );
}
