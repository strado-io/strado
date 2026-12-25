// Fakes shared by the command box and jarvis tests.
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import type { JarvisPorts } from './execute';
import type { ActionId, ParseContext, Plan, Step, StepOf, TabRef } from './types';

/** The worktree the box tests are in. */
export const P = '/wt/FD-1';
export const ref = (mode: TabRef['mode'], sessionId: string): TabRef => ({ worktreePath: P, mode, sessionId });
export function step<A extends ActionId>(action: A, args: StepOf<A>['args'], over: Partial<StepOf<A>> = {}): Step {
  return { action, args, target: { kind: 'none' }, risk: 'layout', where: 'hub', undoable: true, needsConfirm: false, chips: [], ...over } as Step;
}
export const plan = (steps: Step[], over: Partial<Plan> = {}): Plan => ({ steps, source: 'rule', summary: 's', executable: true, ...over });

export const navStub = () => ({ worktree: vi.fn(), focus: vi.fn(), workspace: vi.fn(), repo: vi.fn(), addRepo: vi.fn(), newWorktree: vi.fn() });
export const serverStub = () => ({
  spawn: vi.fn(), run: vi.fn(), interrupt: vi.fn(), close: vi.fn(), message: vi.fn(), recap: vi.fn(), startServer: vi.fn(), stopServer: vi.fn(),
  answerCall: vi.fn(), dismissCall: vi.fn(), interruptAgent: vi.fn(),
});
/** Ports with no worktree on screen. */
export const serverPorts = (over: Partial<JarvisPorts['server']> = {}): JarvisPorts => ({ hub: null, nav: navStub(), server: { ...serverStub(), ...over } });

/** The desktop shell's speech bridge: tests emit its events. */
export function fakeVoice() {
  let listener: ((e: StradoVoiceEvent) => void) | null = null;
  const bridge = {
    available: true,
    start: vi.fn(async (_names: string[]) => {}), stop: vi.fn(async () => {}), cancel: vi.fn(async () => {}),
    onEvent: (cb: (e: StradoVoiceEvent) => void) => { listener = cb; return () => { listener = null; }; },
  };
  return { bridge, emit: (e: StradoVoiceEvent) => act(() => { listener?.(e); }) };
}

export const W = '/wt/app';
/** A worktree with a claude (alias reviewer), a codex and a shell; one of the agents is working. */
export const agentsCtx = (busy: 'claude' | 'codex'): ParseContext => ({
  tabs: [
    { worktreePath: W, mode: 'claude', sessionId: '1', label: 'Claude 1', busy: busy === 'claude', agentId: 'claude-1@app', alias: 'reviewer' },
    { worktreePath: W, mode: 'codex', sessionId: '1', label: 'Codex 1', busy: busy === 'codex', agentId: 'codex-1@app' },
    { worktreePath: W, mode: 'shell', sessionId: '1', label: 'Shell 1', busy: false, agentId: 'shell-1@app' },
  ],
  focused: { worktreePath: W, mode: 'claude', sessionId: '1' }, lastActedOn: null, currentWorktree: W,
  worktrees: [{ path: W, name: 'app' }], focuses: [], packageScripts: {},
  peers: [
    { agentId: 'claude-1@app', alias: 'reviewer', mode: 'claude', worktreePath: W },
    { agentId: 'codex-1@app', alias: null, mode: 'codex', worktreePath: W },
    { agentId: 'shell-1@app', alias: null, mode: 'shell', worktreePath: W },
  ],
});
