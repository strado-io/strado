import { describe, expect, it } from 'vitest';
import { antigravityKey, claudeKey, codexKey, opencodeKey, parseSessionKey, piKey, runKey, sessionKeyFor, sessionEnv, sessionsPayload, shellKey, TAB_MODES, tabModeOf } from '../../src/services/terminalManager';

// Every literal is a contract: a running daemon holds these keys across an app
// update, so tab 1 keeps its un-suffixed (for Claude, bare) form.
describe('session keys', () => {
  const keyOf = { claude: claudeKey, shell: shellKey, codex: codexKey, opencode: opencodeKey, pi: piKey };
  it.each([
    ['claude', '1', '/wt/a'],
    ['claude', '2', '/wt/a\0claude:2'],
    ['claude', '10', '/wt/a\0claude:10'],
    ['shell', '1', '/wt/a\0shell'],
    ['shell', '2', '/wt/a\0shell:2'],
    ['shell', '10', '/wt/a\0shell:10'],
    ['codex', '1', '/wt/a\0codex'],
    ['codex', '2', '/wt/a\0codex:2'],
    ['opencode', '1', '/wt/a\0opencode'],
    ['opencode', '2', '/wt/a\0opencode:2'],
    ['pi', '1', '/wt/a\0pi'],
    ['pi', '2', '/wt/a\0pi:2'],
  ] as const)('%s %s', (mode, id, key) => {
    expect(keyOf[mode]('/wt/a', id)).toBe(key);
    expect(parseSessionKey(key)).toEqual({ path: '/wt/a', mode, id });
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
