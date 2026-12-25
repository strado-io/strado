import type { Worktree } from '../types';
import { AGENT_MODES, AGENT_NAME, agentTabStatus, isAgentMode, shellHostedAgent } from './agentTabStatus';

export type SessionChip = {
  path: string;
  mode: 'claude' | 'shell' | 'codex' | 'opencode' | 'pi' | 'antigravity' | 'browser';
  sessionId: string;
  claudeStatus?: 'idle' | 'working' | 'waiting';
  codexStatus?: 'idle' | 'working' | 'waiting';
  opencodeStatus?: 'idle' | 'working' | 'waiting';
  piStatus?: 'idle' | 'working' | 'waiting';
  antigravityStatus?: 'idle' | 'working' | 'waiting';
  /** For a shell chip: the agent launched by hand inside that tab, if any. */
  hostedAgent?: 'claude' | 'codex' | 'opencode' | 'pi' | 'antigravity';
};

const HAS_SESSION = {
  claude: 'hasClaudeSession', codex: 'hasCodexSession', opencode: 'hasOpencodeSession', pi: 'hasPiSession', antigravity: 'hasAntigravitySession',
} as const;

export function hasSession(w: Worktree, browserTabs?: Set<string>): boolean {
  return AGENT_MODES.some((m) => w[HAS_SESSION[m]]) || !!w.hasShellSession || !!browserTabs?.has(w.path);
}

// browserTabs: client-side Browser preview tabs (see hooks/browserTabs) — the
// server doesn't know about them, so callers pass them in.
export function sessionChips(worktrees: Worktree[], browserTabs?: Set<string>): SessionChip[] {
  const chips: SessionChip[] = [];
  for (const w of worktrees) {
    // One chip PER session, coloured by that session's own status (falling back
    // to the worktree aggregate for older payloads that lack the by-id map), so
    // the rail names the exact session that's working — same grammar the hub
    // tab strip already uses.
    // `?.length ? … : fallback` (not `??`) so a present-but-empty array can't
    // hide a live session when hasXSession is set — always at least one chip.
    for (const mode of AGENT_MODES) {
      const live = w[`${mode}Sessions` as const];
      for (const id of live?.length ? live : w[HAS_SESSION[mode]] ? ['1'] : []) {
        chips.push({
          path: w.path, mode, sessionId: id,
          [`${mode}Status`]: agentTabStatus(id, w[`${mode}StatusById` as const], w[`${mode}Status` as const]),
        });
      }
    }
    const shellIds = w.shellSessions ?? (w.hasShellSession ? ['1'] : []);
    for (const id of shellIds) {
      // A Shell tab carries the status of whatever agent was launched by hand
      // inside it — never the worktree aggregate, which would light up every
      // shell of a worktree whose Claude tab is working.
      const hosted = shellHostedAgent(id, {
        claude: w.claudeStatusById, codex: w.codexStatusById,
        opencode: w.opencodeStatusById, pi: w.piStatusById, antigravity: w.antigravityStatusById,
      });
      chips.push({
        path: w.path, mode: 'shell', sessionId: id,
        hostedAgent: hosted?.mode,
        ...(hosted ? { [`${hosted.mode}Status`]: hosted.status } : {}),
      });
    }
    if (browserTabs?.has(w.path)) {
      chips.push({ path: w.path, mode: 'browser', sessionId: '1' });
    }
  }
  return chips;
}

export function chipStatus(c: SessionChip): 'idle' | 'working' | 'waiting' | undefined {
  const mode = c.mode === 'shell' ? c.hostedAgent : c.mode;
  return mode && isAgentMode(mode) ? c[`${mode}Status` as const] : undefined;
}

const DISPLAY_BASE: Record<SessionChip['mode'], string> = {
  ...AGENT_NAME, shell: 'Shell', browser: 'Browser',
};

export function displayLabel(c: SessionChip): string {
  const base = DISPLAY_BASE[c.mode];
  return c.sessionId && c.sessionId !== '1' ? `${base} ${c.sessionId}` : base;
}
