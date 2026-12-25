import { describe, expect, it } from 'vitest';
import { pickSessionFields } from './runners.js';
import { runnerSessionPath } from './runners.js';

describe('pickSessionFields', () => {
  it('carries every session/status field a runner reports', () => {
    const w = {
      hasClaudeSession: true, claudeStatus: 'working', claudeStatusById: { '1': 'working' },
      claudeSessions: ['1', '2'], parkedClaudeSessions: ['2'],
      hasCodexSession: true, codexStatus: 'idle', codexStatusById: { '1': 'idle' }, codexSessions: ['1'],
      hasOpencodeSession: true, opencodeStatus: 'waiting', opencodeStatusById: { '2': 'waiting' }, opencodeSessions: ['2'],
      hasPiSession: true, piStatus: 'idle', piStatusById: { '3': 'idle' }, piSessions: ['3'],
      hasAntigravitySession: true, antigravityStatus: 'working', antigravityStatusById: { '4': 'working' }, antigravitySessions: ['4'],
      hasShellSession: true, shellSessions: ['1', '2'],
    } satisfies Parameters<typeof pickSessionFields>[0];
    expect(pickSessionFields({ ...w, path: '/wt' } as typeof w)).toEqual(w);
  });
});

describe('runnerSessionPath', () => {
  it('omits the id query when the id is the default session', () => {
    expect(runnerSessionPath({ remoteWsId: 'ws1', path: '/w/FD-1', mode: 'claude' }))
      .toBe('/api/w/ws1/worktrees/%2Fw%2FFD-1/sessions/claude');
    expect(runnerSessionPath({ remoteWsId: 'ws1', path: '/w/FD-1', mode: 'claude', id: '1' }))
      .toBe('/api/w/ws1/worktrees/%2Fw%2FFD-1/sessions/claude');
  });
  it('adds the id query for a non-default session', () => {
    expect(runnerSessionPath({ remoteWsId: 'ws1', path: '/w/FD-1', mode: 'shell', id: '2' }))
      .toBe('/api/w/ws1/worktrees/%2Fw%2FFD-1/sessions/shell?id=2');
  });
});
