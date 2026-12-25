import { describe, expect, it } from 'vitest';
import { antigravityKey, claudeKey, codexKey, opencodeKey, parseSessionKey, piKey, runKey, sessionKeyFor, sessionEnv, sessionsPayload, shellKey, TAB_MODES, tabModeOf } from '../../src/services/terminalManager';

describe('opencodeKey', () => {
  it('uses the legacy suffix-only key for opencode id 1', () => {
    expect(opencodeKey('/wt/a', '1')).toBe('/wt/a\0opencode');
  });

  it('round-trips through parseSessionKey for suffixed ids', () => {
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(opencodeKey('/x', id))).toEqual({ path: '/x', mode: 'opencode', id });
    }
  });
});

describe('piKey', () => {
  it('uses the legacy suffix-only key for pi id 1', () => {
    expect(piKey('/wt/a', '1')).toBe('/wt/a\0pi');
  });

  it('round-trips through parseSessionKey for suffixed ids', () => {
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(piKey('/x', id))).toEqual({ path: '/x', mode: 'pi', id });
    }
  });
});

describe('antigravityKey', () => {
  it('follows the same pattern, and its keys parse back', () => {
    expect(antigravityKey('/wt/a', '1')).toBe('/wt/a\0antigravity');
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(antigravityKey('/x', id))).toEqual({ path: '/x', mode: 'antigravity', id });
    }
    expect(sessionsPayload([parseSessionKey(antigravityKey('/x', '2'))])).toMatchObject({ hasAntigravitySession: true, antigravitySessions: ['2'], hasShellSession: false });
  });
});

describe('tabModeOf', () => {
  it('knows every kind of tab, takes none for Claude, and never guesses', () => {
    for (const m of TAB_MODES) expect(tabModeOf(m)).toBe(m);
    expect(tabModeOf(undefined)).toBe('claude');
    expect(tabModeOf('newagent')).toBeNull();
  });
});

describe('codexKey', () => {
  it('uses the legacy suffix-only key for codex id 1', () => {
    expect(codexKey('/wt/a', '1')).toBe('/wt/a\0codex');
  });

  it('suffixes the id for codex sessions beyond 1', () => {
    expect(codexKey('/wt/a', '2')).toBe('/wt/a\0codex:2');
  });

  it('round-trips through parseSessionKey', () => {
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(codexKey('/x', id))).toEqual({ path: '/x', mode: 'codex', id });
    }
  });
});

describe('sessionsPayload', () => {
  it('reports id lists and has-flags for a worktree from its live sessions', () => {
    const live = [
      { path: '/wt/a', mode: 'claude' as const, id: '2' },
      { path: '/wt/a', mode: 'claude' as const, id: '1' },
      { path: '/wt/a', mode: 'shell' as const, id: '3' },
      { path: '/wt/a', mode: 'shell' as const, id: '1' },
      { path: '/wt/a', mode: 'codex' as const, id: '2' },
      { path: '/wt/a', mode: 'opencode' as const, id: '1' },
      { path: '/wt/a', mode: 'pi' as const, id: '2' },
    ];
    expect(sessionsPayload(live)).toEqual({
      hasClaudeSession: true,
      hasCodexSession: true,
      hasOpencodeSession: true,
      hasPiSession: true,
      hasAntigravitySession: false,
      hasShellSession: true,
      shellSessions: ['1', '3'],
      claudeSessions: ['1', '2'],
      parkedClaudeSessions: [],
      codexSessions: ['2'],
      opencodeSessions: ['1'],
      piSessions: ['2'],
      antigravitySessions: [],
    });
  });

  it('lists parked Claude tabs with the live ones, flagged, without duplicating', () => {
    const live = [{ path: '/wt/a', mode: 'claude' as const, id: '1' }];
    const p = sessionsPayload(live, ['3', '1']);
    expect(p.claudeSessions).toEqual(['1', '3']);
    // id 1 is live again (resumed) — only 3 is still parked
    expect(p.parkedClaudeSessions).toEqual(['3']);
    expect(sessionsPayload([], ['2']).hasClaudeSession).toBe(true);
  });

  it('is all-empty for no sessions', () => {
    expect(sessionsPayload([])).toEqual({
      hasClaudeSession: false,
      hasCodexSession: false,
      hasOpencodeSession: false,
      hasPiSession: false,
      hasAntigravitySession: false,
      hasShellSession: false,
      shellSessions: [],
      claudeSessions: [],
      parkedClaudeSessions: [],
      codexSessions: [],
      opencodeSessions: [],
      piSessions: [],
      antigravitySessions: [],
    });
  });
});

describe('sessionEnv', () => {
  it('stamps the session id from the key so hooks can attribute status', () => {
    expect(sessionEnv('/wt/a', '/wt/a').STRADO_SESSION_ID).toBe('1');
    expect(sessionEnv('/wt/a\0claude:2', '/wt/a').STRADO_SESSION_ID).toBe('2');
    expect(sessionEnv('/wt/a\0shell:3', '/wt/a').STRADO_SESSION_ID).toBe('3');
  });

  it('a Run terminal is no tab: an agent typed there must not report as tab 1 or as Shell 2', () => {
    // An id the status routes refuse; without one they take the agent for tab 1.
    for (const key of [runKey('/wt/a'), runKey('/wt/a', 'db2')]) {
      const env = sessionEnv(key, '/wt/a');
      expect([env.STRADO_SESSION_ID, env.STRADO_SESSION_MODE]).toEqual(['run', 'run']);
    }
  });

  it('keeps the worktree and status-port vars', () => {
    const env = sessionEnv('/wt/a\0claude:2', '/wt/a');
    expect(env.STRADO_WORKTREE).toBe('/wt/a');
    expect(env.STRADO_STATUS_PORT).toBeDefined();
  });
});

describe('claudeKey', () => {
  it('uses the bare path for claude id 1 so live sessions survive', () => {
    expect(claudeKey('/wt/a', '1')).toBe('/wt/a');
  });

  it('suffixes the id for claude sessions beyond 1', () => {
    expect(claudeKey('/wt/a', '2')).toBe('/wt/a\0claude:2');
    expect(claudeKey('/wt/a', '10')).toBe('/wt/a\0claude:10');
  });
});

describe('shellKey', () => {
  it('uses the legacy key form for shell id 1', () => {
    expect(shellKey('/wt/a', '1')).toBe('/wt/a\0shell');
  });

  it('suffixes the id for shells beyond 1', () => {
    expect(shellKey('/wt/a', '2')).toBe('/wt/a\0shell:2');
    expect(shellKey('/wt/a', '10')).toBe('/wt/a\0shell:10');
  });
});

describe('parseSessionKey', () => {
  it('parses a bare path as claude id 1', () => {
    expect(parseSessionKey('/wt/a')).toEqual({ path: '/wt/a', mode: 'claude', id: '1' });
  });

  it('parses the legacy shell key as shell id 1', () => {
    expect(parseSessionKey('/wt/a\0shell')).toEqual({ path: '/wt/a', mode: 'shell', id: '1' });
  });

  it('parses suffixed shell keys', () => {
    expect(parseSessionKey('/wt/a\0shell:3')).toEqual({ path: '/wt/a', mode: 'shell', id: '3' });
  });

  it('round-trips through shellKey', () => {
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(shellKey('/x', id))).toEqual({ path: '/x', mode: 'shell', id });
    }
  });

  it('parses the codex key as codex id 1', () => {
    expect(parseSessionKey('/wt/a\0codex')).toEqual({ path: '/wt/a', mode: 'codex', id: '1' });
  });

  it('parses the opencode key as opencode id 1', () => {
    expect(parseSessionKey('/wt/a\0opencode')).toEqual({ path: '/wt/a', mode: 'opencode', id: '1' });
  });

  it('parses the pi key as pi id 1', () => {
    expect(parseSessionKey('/wt/a\0pi')).toEqual({ path: '/wt/a', mode: 'pi', id: '1' });
  });

  it('parses suffixed claude keys', () => {
    expect(parseSessionKey('/wt/a\0claude:2')).toEqual({ path: '/wt/a', mode: 'claude', id: '2' });
  });

  it('round-trips through claudeKey', () => {
    for (const id of ['1', '2', '7']) {
      expect(parseSessionKey(claudeKey('/x', id))).toEqual({ path: '/x', mode: 'claude', id });
    }
  });
});

describe('sessionKeyFor', () => {
  it('maps each mode to its key helper, honouring the id-1 special cases', () => {
    expect(sessionKeyFor('claude', '/wt', '1')).toBe(claudeKey('/wt', '1'));
    expect(sessionKeyFor('claude', '/wt', '2')).toBe(claudeKey('/wt', '2'));
    expect(sessionKeyFor('codex', '/wt', '1')).toBe(codexKey('/wt', '1'));
    expect(sessionKeyFor('opencode', '/wt', '3')).toBe(opencodeKey('/wt', '3'));
    expect(sessionKeyFor('pi', '/wt', '1')).toBe(piKey('/wt', '1'));
    expect(sessionKeyFor('shell', '/wt', '2')).toBe(shellKey('/wt', '2'));
  });

  it('files a shell-hosted agent (id "shell:N") under the Shell tab key for every mode', () => {
    for (const mode of TAB_MODES) {
      expect(sessionKeyFor(mode, '/wt', 'shell:1')).toBe(shellKey('/wt', '1'));
      expect(sessionKeyFor(mode, '/wt', 'shell:4')).toBe(shellKey('/wt', '4'));
    }
  });
});
