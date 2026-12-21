import { useEffect, useState } from 'react';
import { api, type AttentionNeed, type WorkspaceAttention } from '../api';
import { subscribeWorktrees } from '../eventStream';

/** An agent's call raises no worktree event, so the list is also re-read this often. */
export const ATTENTION_POLL_MS = 5_000;
const THROTTLE_MS = 500;

/** Who needs you, in every workspace. Null until the first answer (and with an
 * older server). A failed load keeps the last answer. */
export function useAttention(): WorkspaceAttention[] | null {
  const [list, setList] = useState<WorkspaceAttention[] | null>(null);
  useEffect(() => {
    let alive = true;
    let seq = 0;
    let last = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      const mine = ++seq;
      try {
        const { workspaces } = await api.attention();
        // Only the newest answer, and only a changed one: the Dashboard re-renders on it.
        const text = JSON.stringify(workspaces);
        if (!alive || mine !== seq || text === last) return;
        last = text;
        setList(workspaces);
      } catch { /* keep what we had */ }
    };
    void load();
    const poll = setInterval(() => void load(), ATTENTION_POLL_MS);
    const off = subscribeWorktrees(() => {
      timer ??= setTimeout(() => { timer = null; void load(); }, THROTTLE_MS);
    });
    return () => { alive = false; clearInterval(poll); if (timer) clearTimeout(timer); off(); };
  }, []);
  return list;
}

/** "wants to run a command", "asks: Which database?", "needs your input". */
export const needText = (n: AttentionNeed): string =>
  n.kind === 'permission' ? `wants to ${n.title}` : n.kind === 'call' ? `asks: ${n.title}` : n.title;

export const needCount = (n: number): string => `${n} agent${n === 1 ? ' needs' : 's need'} you`;

export type AttentionTarget = Pick<AttentionNeed, 'agentId' | 'mode' | 'sessionId' | 'worktreePath'>;
export type AttentionAlert = { wsId: string; kind: 'needs' | 'finished'; target: AttentionTarget; title: string; body: string };

/** What to announce between two looks, for every workspace but `openWsId`
 * (the open one has its own notifications). The first look announces nothing. */
export function attentionAlerts(prev: WorkspaceAttention[] | null, next: WorkspaceAttention[], openWsId: string): AttentionAlert[] {
  if (!prev) return [];
  const out: AttentionAlert[] = [];
  for (const ws of next) {
    const before = prev.find((p) => p.id === ws.id);
    if (ws.id === openWsId || !before) continue;
    for (const n of ws.needs) {
      const had = before.needs.filter((p) => p.agentId === n.agentId);
      // The same ask, or one that only lost its details (its held request expired).
      if (had.some((p) => p.id === n.id) || (n.kind === 'input' && had.length > 0)) continue;
      const text = needText(n);
      out.push({ wsId: ws.id, kind: 'needs', target: n, title: `${ws.name} · ${n.worktreeName}: ${n.name} needs you`, body: text.charAt(0).toUpperCase() + text.slice(1) });
    }
    for (const f of ws.finished) {
      if (ws.needs.some((n) => n.agentId === f.agentId)) continue;
      const at = before.finished.find((p) => p.agentId === f.agentId)?.at ?? 0;
      if (f.at > at) out.push({ wsId: ws.id, kind: 'finished', target: f, title: `${ws.name} · ${f.worktreeName}: ${f.name} finished`, body: '' });
    }
  }
  return out;
}
