import { describe, expect, it } from 'vitest';
import type { WorkspaceAttention } from '../api';
import { attentionAlerts } from './needsYou';

const who = { agentId: 'claude-1@fix', name: 'claude-1', mode: 'claude', sessionId: '1', worktreePath: '/w/fix', worktreeName: 'fix' };
const need = (id: string, kind: 'call' | 'permission' | 'input' = 'permission', title = 'run a command') => ({ ...who, id, kind, title });
const ws = (id: string, over: Partial<WorkspaceAttention> = {}): WorkspaceAttention => ({ id, name: id.toUpperCase(), needs: [], finished: [], ...over });

describe('attentionAlerts: what is new in the workspaces you are not in', () => {
  it('the first look announces nothing', () => {
    expect(attentionAlerts(null, [ws('b', { needs: [need('p1')], finished: [{ ...who, at: 5 }] })], 'a')).toEqual([]);
  });

  it('a new ask names the workspace, worktree, agent and what it wants; the same ask is not repeated', () => {
    const next = [ws('b', { needs: [need('p1')] })];
    expect(attentionAlerts([ws('b')], next, 'a')).toEqual([
      expect.objectContaining({ wsId: 'b', kind: 'needs', title: 'B · fix: claude-1 needs you', body: 'Wants to run a command' }),
    ]);
    expect(attentionAlerts(next, next, 'a')).toEqual([]);
  });

  it('a permission that turns into a plain prompt is the same ask; a second permission is a new one', () => {
    const before = [ws('b', { needs: [need('p1')] })];
    expect(attentionAlerts(before, [ws('b', { needs: [need('input:x', 'input', 'needs your input')] })], 'a')).toEqual([]);
    expect(attentionAlerts(before, [ws('b', { needs: [need('p2')] })], 'a')).toHaveLength(1);
  });

  it('a turn that ends announces once; not while the agent needs you anyway', () => {
    const fin = (at: number, needs: WorkspaceAttention['needs'] = []) => [ws('b', { finished: [{ ...who, at }], needs })];
    expect(attentionAlerts([ws('b')], fin(5), 'a')).toEqual([expect.objectContaining({ kind: 'finished', title: 'B · fix: claude-1 finished' })]);
    expect(attentionAlerts(fin(5), fin(5), 'a')).toEqual([]);
    expect(attentionAlerts(fin(5), fin(9), 'a')).toHaveLength(1);
    expect(attentionAlerts(fin(5, [need('p1')]), fin(9, [need('p1')]), 'a')).toEqual([]);
  });

  it('the open workspace is left to its own notifications', () => {
    expect(attentionAlerts([ws('a')], [ws('a', { needs: [need('p1')], finished: [{ ...who, at: 5 }] })], 'a')).toEqual([]);
  });
});
