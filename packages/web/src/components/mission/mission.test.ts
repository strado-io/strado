import { describe, expect, it } from 'vitest';
import type { StationDto } from '../../api';
import { cardAgent, focusWorktreesOf, missionStations } from './mission';

const st = (over: Partial<StationDto> = {}): StationDto => ({
  agentId: 'claude-1@app', alias: null, name: 'claude-1', mode: 'claude', worktreePath: '/wt/a', worktreeName: 'a', sessionId: '1',
  lifecycle: 'idle', live: true, calls: [], lastActivityAt: null, ...over,
});
const ap = (id: string, createdAt: number) => ({ id, kind: 'command' as const, title: 'Bash', detail: 'npm test', createdAt });

describe('mission rows', () => {
  it('focusWorktreesOf: the Focus\'s local members as paths; no Focus = null', () => {
    expect(focusWorktreesOf({ members: ['local:/wt/a', 'remote:x', 'local:/wt/b'] })).toEqual(['/wt/a', '/wt/b']);
    expect(focusWorktreesOf(null)).toBeNull();
  });
  it('missionStations: scoped (Focus + needs-you from outside), in a fixed order (worktree, then tab), never by state', () => {
    const list = [st({ agentId: 'a1' }), st({ agentId: 'b1', worktreePath: '/wt/b', worktreeName: 'b' }), st({ agentId: 'b2', worktreePath: '/wt/b', worktreeName: 'b', approvals: [ap('x', 1)] }), st({ agentId: 'a2', lifecycle: 'working' })];
    const r = missionStations(list, ['/wt/a']);
    expect(r.map((s) => s.agentId)).toEqual(['a1', 'a2', 'b2']);
    expect(r[2]!.outside).toBe(true);
    expect(missionStations(list, null)).toHaveLength(4);
  });
  it('cardAgent: what its line shows, by its alias when it has one', () => {
    expect(cardAgent(st({ alias: 'rev', lifecycle: 'working', calls: [{ id: 'e1', title: 'Which DB?', body: 'b', createdAt: 1 }] })))
      .toEqual({ agentId: 'claude-1@app', name: 'rev', mode: 'claude', state: 'needs_you', calls: [{ id: 'e1', title: 'Which DB?' }] });
    expect(cardAgent(st())).toMatchObject({ name: 'claude-1', state: 'idle', calls: [] });
  });
});
