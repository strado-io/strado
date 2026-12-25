import { useEffect, useState } from 'react';
import { api } from '../../api';
import { LoadFailed } from './LoadFailed';

/** What the app itself contacts. Keep it true: grep the packages for fetch and https:// when it changes. */
const SERVICES: [name: string, why: string][] = [
  ['Strado (api.strado.io)', 'signing in and checking your account, your organization, update checks, feedback you send, and the usage counts above.'],
  ['Your runners, if you use any', 'your code and sessions there, and the agent logins and keys you give them. This traffic passes through Strado’s relay.'],
  ['GitHub, GitLab, Jira and Linear', 'your repositories, reviews and tickets, for the ones you connect. Linking the GitHub App and Linear goes through api.strado.io. Strado also checks that the GitHub or GitLab host of a repository answers.'],
  ['Anthropic and OpenAI', 'how much of your Claude and Codex plans is used, read with the login those agents have on this machine.'],
  ['Anthropic, OpenRouter and ElevenLabs', 'the command box and its voice, with the keys you add. Local only, under Command box, turns this off.'],
  ['raw.githubusercontent.com', 'a public list of model prices, for the cost figures.'],
];

export function PrivacySection() {
  const [optOut, setOptOut] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoadFailed(false);
    api.profile.get().then((p) => setOptOut(p.telemetryOptOut)).catch(() => setLoadFailed(true));
  };
  useEffect(load, []);

  if (optOut === null && !loadFailed) return <div className="text-sm text-zinc-600">Loading…</div>;

  const toggle = async () => {
    const next = !optOut;
    setOptOut(next);
    setError(null);
    try {
      await api.profile.save({ telemetryOptOut: next });
    } catch (e) {
      setOptOut(!next);
      setError((e as Error).message);
    }
  };

  return (
    <div className="max-w-lg">
      <h2 className="mb-4 text-base font-semibold text-zinc-100">Privacy</h2>
      {loadFailed ? <LoadFailed what="this setting" onRetry={load} /> : <label className="flex items-start gap-3">
        <input
          type="checkbox"
          aria-label="Send usage counts"
          checked={!optOut}
          onChange={toggle}
          className="mt-0.5 h-4 w-4 accent-sky-600"
        />
        <span>
          <span className="text-sm text-zinc-200">Send usage counts</span>
          <span className="block text-xs text-zinc-500">
            Counters and feature names only — never code, paths, branches, or ticket content.
            Sent with your sign-in token, so they can be linked to your account. Takes effect next launch.
          </span>
        </span>
      </label>}
      {error && <div className="mt-3 rounded bg-red-900/40 px-3 py-2 text-xs text-red-200">{error}</div>}
      <div className="mt-6 text-xs leading-relaxed text-zinc-500">
        <p>Strado runs on this computer. It contacts:</p>
        <ul aria-label="Services Strado contacts" className="mt-2 list-disc space-y-1.5 pl-4">
          {SERVICES.map(([name, why]) => <li key={name}><span className="text-zinc-300">{name}</span>: {why}</li>)}
        </ul>
        <p className="mt-2">The agents, plugins and commands you run, and pages you open in the browser, make connections of their own.</p>
      </div>
    </div>
  );
}
