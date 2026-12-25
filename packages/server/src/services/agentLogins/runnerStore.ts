// What a laptop synced to this runner, kept 0600 beside the runner's state.
//
// Stored before any container work, because a sync must be fast and a fresh
// runner has no image yet: every sandbox provision re-applies `volume` to the
// HOME volume, so the first sandbox on a new host still comes up logged in.
// The Claude token never enters the volume — it reaches sandboxes only as
// CLAUDE_CODE_OAUTH_TOKEN in their 0600 env-file, at create.
import fsp from 'node:fs/promises';
import { z } from 'zod';
import type { AgentName } from './types.js';
import { createSerial, stateFile, writePrivateFile } from '../stateFiles.js';

const StaticProviders = z.record(
  z.union([
    z.object({ type: z.literal('api'), key: z.string().min(1) }),
    z.object({ type: z.literal('oauth'), access: z.string().min(1), refresh: z.literal(''), expires: z.number() }),
  ]),
);
const StoreSchema = z.object({
  /** issuedAt of the last bundle accepted; anything not newer is a replay. */
  lastIssuedAt: z.number().optional(),
  claudeToken: z.string().min(1).optional(),
  /** trustPaths are per worktree and never stored. */
  volume: z
    .object({
      claude: z
        .object({ oauthAccount: z.record(z.unknown()).optional(), lastOnboardingVersion: z.string().optional() })
        .optional(),
      codex: z.object({ apiKey: z.string().min(1) }).optional(),
      opencode: z.object({ providers: StaticProviders }).optional(),
      pi: z.object({ providers: StaticProviders }).optional(),
    })
    .optional(),
  /** Entries the volume may still hold from before a write that did not land.
   *  A Disconnect removes them, so none are kept for a disconnected agent. */
  unwritten: z.object({ codex: z.array(z.string().min(1)), opencode: StaticProviders, pi: StaticProviders }).partial().optional(),
  /** Agents the user disconnected here: a sync skips them until an explicit
   *  Connect of that agent (or a device login) brings them back. */
  disconnected: z.array(z.enum(['claude', 'codex', 'opencode', 'pi'])).optional(),
  /** ms epoch an agent's login last changed here (sync with a different
   *  value, disconnect, device login): a container made before it is stale. */
  changedAt: z.object({ claude: z.number(), codex: z.number(), opencode: z.number(), pi: z.number() }).partial().optional(),
  /** Logins a Connect made on this runner (device logins), which Disconnect
   *  removes along with the synced entries: codex's auth file, opencode ids. */
  managed: z
    .object({ codex: z.boolean().optional(), opencode: z.array(z.string().max(64)).max(64).optional() })
    .optional(),
});

export type RunnerAgentLogins = z.infer<typeof StoreSchema>;
export type StoredVolume = NonNullable<RunnerAgentLogins['volume']>;

/** The store with `agents` marked as changed now. */
export const markChanged = (s: RunnerAgentLogins, agents: AgentName[], now = Date.now()): RunnerAgentLogins =>
  agents.length ? { ...s, changedAt: { ...s.changedAt, ...Object.fromEntries(agents.map((a) => [a, now])) } } : s;

// Every read-modify-write of the store goes through here: a sync, a
// disconnect and a device login finishing must not overwrite each other.
export const withRunnerStoreLock = createSerial();

export function runnerAgentLoginsPath(): string {
  return stateFile('agent-logins-runner.json');
}

/** Throws when the file is there but can't be read: a writer that took that
 *  for an empty store would wipe it. */
export async function readRunnerAgentLogins(): Promise<RunnerAgentLogins> {
  let raw: string;
  try {
    raw = await fsp.readFile(runnerAgentLoginsPath(), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error('runner login store unreadable');
  }
  try {
    return StoreSchema.parse(JSON.parse(raw));
  } catch {
    return {};
  }
}

export async function writeRunnerAgentLogins(next: RunnerAgentLogins): Promise<void> {
  const p = runnerAgentLoginsPath();
  const unwritten = Object.entries(next.unwritten ?? {}).filter(([a]) => !next.disconnected?.includes(a as AgentName));
  const clean: RunnerAgentLogins = {
    ...(next.lastIssuedAt !== undefined ? { lastIssuedAt: next.lastIssuedAt } : {}),
    ...(next.claudeToken?.trim() ? { claudeToken: next.claudeToken.trim() } : {}),
    ...(next.volume && Object.keys(next.volume).length ? { volume: next.volume } : {}),
    ...(unwritten.length ? { unwritten: Object.fromEntries(unwritten) } : {}),
    ...(next.managed && (next.managed.codex || next.managed.opencode?.length) ? { managed: next.managed } : {}),
    ...(next.disconnected?.length ? { disconnected: [...new Set(next.disconnected)] } : {}),
    ...(next.changedAt && Object.keys(next.changedAt).length ? { changedAt: next.changedAt } : {}),
  };
  if (!Object.keys(clean).length) {
    await fsp.rm(p, { force: true });
    return;
  }
  // Atomic: a half file would read as empty and reset lastIssuedAt.
  await writePrivateFile(p, JSON.stringify(clean) + '\n');
}

export async function readRunnerClaudeToken(): Promise<string | null> {
  return (await readRunnerAgentLogins()).claudeToken ?? null;
}
