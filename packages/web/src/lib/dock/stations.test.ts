import { describe, expect, it } from 'vitest';
import type { StationDto } from '../../api';
import { lightOf, scopeStations, sortStations, stateOf } from './stations';

const st = (over: Partial<StationDto> = {}): StationDto => ({
  agentId: 'claude-1@app', alias: null, name: 'claude-1', mode: 'claude', worktreePath: '/wt/a', worktreeName: 'a', sessionId: '1',
  lifecycle: 'idle', live: true, calls: [], lastActivityAt: null, ...over,
});
const call = { id: 'e1', title: 'Which DB?', body: '', createdAt: 1 };

describe('lightOf', () => {
  it('a call to you outranks everything; offline next; then working; else idle', () => {
    expect(lightOf(st({ calls: [call], lifecycle: 'working' }))).toBe('calling');
    expect(lightOf(st({ calls: [call], live: false }))).toBe('calling');
    expect(lightOf(st({ live: false, lifecycle: 'working' }))).toBe('offline');
    expect(lightOf(st({ lifecycle: 'working' }))).toBe('working');
    expect(lightOf(st({ lifecycle: 'needs_input', needsYou: true }))).toBe('calling'); // a permission prompt is a call too
    expect(lightOf(st({ lifecycle: 'starting' }))).toBe('idle');
  });
});

// Mission Control: one state per station, the order and the scope.
const approval = { id: 'a1', kind: 'command' as const, title: 'Run npm test', detail: 'npm test', createdAt: 1 };

describe('stateOf', () => {
  it('needs you (a call, a pending approval, or the server says so) outranks offline and working', () => {
    expect(stateOf(st({ calls: [call], live: false }))).toBe('needs_you');
    expect(stateOf(st({ approvals: [approval], lifecycle: 'working' }))).toBe('needs_you');
    expect(stateOf(st({ needsYou: true }))).toBe('needs_you');
    expect(stateOf(st({ live: false, lifecycle: 'working' }))).toBe('offline');
    expect(stateOf(st({ lifecycle: 'working' }))).toBe('working');
    expect(stateOf(st({ lifecycle: 'starting' }))).toBe('idle');
    expect(stateOf(st({ approvals: [] }))).toBe('idle');
  });
});

describe('sortStations', () => {
  it('worktree, then tab order: the state never moves an agent; does not touch the input', () => {
    const input = [
      st({ agentId: 'off', live: false }),
      st({ agentId: 'idle-b', worktreePath: '/wt/b', worktreeName: 'b' }),
      st({ agentId: 'idle-a2', mode: 'codex' }),
      st({ agentId: 'idle-a1' }),
      st({ agentId: 'work', lifecycle: 'working' }),
      st({ agentId: 'ask', approvals: [approval] }),
    ];
    const copy = [...input];
    const order = sortStations(input).map((s) => s.agentId);
    expect(order.at(-1)).toBe('idle-b'); // worktree b after a, whatever the states
    expect(order.indexOf('idle-a2')).toBeGreaterThan(order.indexOf('idle-a1')); // codex after claude in a's tab order
    // Changing a state keeps the order.
    const asked = input.map((s) => (s.agentId === 'idle-a1' ? { ...s, approvals: [approval] } : s));
    expect(sortStations(asked).map((s) => s.agentId)).toEqual(order);
    expect(input).toEqual(copy);
  });
});

describe('scopeStations', () => {
  const a1 = st({ agentId: 'a1' });
  const b1 = st({ agentId: 'b1', worktreePath: '/wt/b', worktreeName: 'b' });
  const b2 = st({ agentId: 'b2', worktreePath: '/wt/b', worktreeName: 'b', approvals: [approval] });
  const c1 = st({ agentId: 'c1', worktreePath: '/wt/c', worktreeName: 'c', calls: [call] });
  const all = [a1, b1, b2, c1];

  it('the Focus\'s worktrees, plus anyone outside it who needs you, flagged outside', () => {
    const r = scopeStations(all, ['/wt/a']);
    expect(r.map((s) => s.agentId)).toEqual(['a1', 'b2', 'c1']);
    expect(r.map((s) => s.outside ?? false)).toEqual([false, true, true]);
    expect(r[1]).toMatchObject({ outside: true, worktreeName: 'b' });
  });
  it('a needs-you station inside the Focus is not flagged', () => {
    expect(scopeStations(all, ['/wt/b']).map((s) => [s.agentId, s.outside ?? false]))
      .toEqual([['b1', false], ['b2', false], ['c1', true]]);
  });
  it('no active Focus: everything, nothing flagged', () => {
    expect(scopeStations(all, null)).toEqual(all);
  });
});
