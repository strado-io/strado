import type { Worktree } from '../types';
import { agentTabStatus, shellHostedAgent } from './agentTabStatus';

export type SessionChip = {
  path: string;
  mode: 'claude' | 'shell' | 'codex' | 'opencode' | 'pi' | 'antigravity' | 'browser';
  sessionId: string;
  modeLabel: string;
  label: string;
  title: string | null;
  claudeStatus?: 'idle' | 'working' | 'waiting';
  codexStatus?: 'idle' | 'working' | 'waiting';
  opencodeStatus?: 'idle' | 'working' | 'waiting';
  piStatus?: 'idle' | 'working' | 'waiting';
  antigravityStatus?: 'idle' | 'working' | 'waiting';
  /** For a shell chip: the agent launched by hand inside that tab, if any. */
  hostedAgent?: 'claude' | 'codex' | 'opencode' | 'pi' | 'antigravity';
};

function label(w: Worktree): string {
  return w.meta?.ticketId ?? w.path.split('/').pop() ?? w.path;
}

function title(w: Worktree): string | null {
  const t = w.meta?.title?.trim();
  return t && t !== label(w) ? t : null;
}

export function hasSession(w: Worktree, browserTabs?: Set<string>): boolean {
  return !!(
    w.hasClaudeSession || w.hasCodexSession || w.hasOpencodeSession || w.hasPiSession || w.hasAntigravitySession || w.hasShellSession ||
    browserTabs?.has(w.path)
  );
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
    const claudeIds = w.claudeSessions?.length ? w.claudeSessions : (w.hasClaudeSession ? ['1'] : []);
    for (const id of claudeIds) {
      chips.push({
        path: w.path, mode: 'claude', sessionId: id,
        modeLabel: id === '1' ? 'claude' : `claude ${id}`,
        label: label(w), title: title(w),
        claudeStatus: agentTabStatus(id, w.claudeStatusById, w.claudeStatus),
      });
    }
    const codexIds = w.codexSessions?.length ? w.codexSessions : (w.hasCodexSession ? ['1'] : []);
    for (const id of codexIds) {
      chips.push({
        path: w.path, mode: 'codex', sessionId: id,
        modeLabel: id === '1' ? 'codex' : `codex ${id}`,
        label: label(w), title: title(w),
        codexStatus: agentTabStatus(id, w.codexStatusById, w.codexStatus),
      });
    }
    const opencodeIds = w.opencodeSessions?.length ? w.opencodeSessions : (w.hasOpencodeSession ? ['1'] : []);
    for (const id of opencodeIds) {
      chips.push({
        path: w.path, mode: 'opencode', sessionId: id,
        modeLabel: id === '1' ? 'opencode' : `opencode ${id}`,
        label: label(w), title: title(w),
        opencodeStatus: agentTabStatus(id, w.opencodeStatusById, w.opencodeStatus),
      });
    }
    const piIds = w.piSessions?.length ? w.piSessions : (w.hasPiSession ? ['1'] : []);
    for (const id of piIds) {
      chips.push({
        path: w.path, mode: 'pi', sessionId: id,
        modeLabel: id === '1' ? 'pi' : `pi ${id}`,
        label: label(w), title: title(w),
        piStatus: agentTabStatus(id, w.piStatusById, w.piStatus),
      });
    }
    const antigravityIds = w.antigravitySessions?.length ? w.antigravitySessions : (w.hasAntigravitySession ? ['1'] : []);
    for (const id of antigravityIds) {
      chips.push({
        path: w.path, mode: 'antigravity', sessionId: id,
        modeLabel: id === '1' ? 'antigravity' : `antigravity ${id}`,
        label: label(w), title: title(w),
        antigravityStatus: agentTabStatus(id, w.antigravityStatusById, w.antigravityStatus),
      });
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
        path: w.path, mode: 'shell', sessionId: id, modeLabel: id === '1' ? 'shell' : `shell ${id}`,
        label: label(w), title: title(w),
        hostedAgent: hosted?.mode,
        ...(hosted ? { [`${hosted.mode}Status`]: hosted.status } : {}),
      });
    }
    if (browserTabs?.has(w.path)) {
      chips.push({
        path: w.path, mode: 'browser', sessionId: '1', modeLabel: 'browser',
        label: label(w), title: title(w),
      });
    }
  }
  return chips;
}

const RANK: Record<string, number> = { waiting: 0, working: 1 };
function rank(w: Worktree): number {
  return w.claudeStatus && w.claudeStatus in RANK ? RANK[w.claudeStatus]! : 2;
}

export function bySessionPriority(a: Worktree, b: Worktree): number {
  return rank(a) - rank(b);
}

export function chipStatus(c: SessionChip): 'idle' | 'working' | 'waiting' | undefined {
  const mode = c.mode === 'shell' ? c.hostedAgent : c.mode;
  if (mode === 'claude') return c.claudeStatus;
  if (mode === 'codex') return c.codexStatus;
  if (mode === 'opencode') return c.opencodeStatus;
  if (mode === 'pi') return c.piStatus;
  if (mode === 'antigravity') return c.antigravityStatus;
  return undefined;
}

const DISPLAY_BASE: Record<SessionChip['mode'], string> = {
  claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', pi: 'Pi', antigravity: 'Antigravity',
  shell: 'Shell', browser: 'Browser',
};

export function displayLabel(c: SessionChip): string {
  const base = DISPLAY_BASE[c.mode];
  return c.sessionId && c.sessionId !== '1' ? `${base} ${c.sessionId}` : base;
}
