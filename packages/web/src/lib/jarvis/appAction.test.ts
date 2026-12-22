import { describe, expect, it, vi } from 'vitest';
import { runAppAction } from './appAction';
import { planFromModel } from './model';
import type { JarvisPorts } from './execute';
import type { ParseContext, Plan } from './types';

const ctx: ParseContext = { tabs: [], focused: null, lastActedOn: null, currentWorktree: null, worktrees: [], focuses: [], packageScripts: {}, peers: [] };
const ports = (sidebar = vi.fn()): JarvisPorts => ({
  hub: null, server: {} as JarvisPorts['server'],
  nav: { worktree: vi.fn(), focus: vi.fn(), workspace: vi.fn(), repo: vi.fn(), addRepo: vi.fn(), newWorktree: vi.fn() },
  app: { page: vi.fn(), settings: vi.fn(), set: vi.fn(), sidebar },
});

describe('runAppAction: one action from an agent, run like the ⌘K box runs it', () => {
  it('hides the sidebar and says so', async () => {
    const sidebar = vi.fn();
    const r = await runAppAction({ action: 'ui.sidebar', args: { show: false }, confirm: false }, { context: () => ctx, ports: () => ports(sidebar) });
    expect(sidebar).toHaveBeenCalledWith(false);
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/sidebar/i);
  });

  it('an action it cannot plan is "not done" with the reason', async () => {
    const r = await runAppAction({ action: 'ui.sidebar', args: { show: 'yes' }, confirm: false }, { context: () => ctx, ports: () => ports() });
    expect(r.ok).toBe(false);
    expect(r.text.length).toBeGreaterThan(0);
  });

  it('a step the box would confirm waits for confirm:true, then runs', async () => {
    // A real planned step, marked as one the box would confirm.
    const real = planFromModel([{ action: 'ui.sidebar', args: { show: false } }], ctx);
    const toPlan = (): Plan => ({ ...real, summary: 'Close shell-2', steps: real.steps.map((st) => ({ ...st, needsConfirm: true })) });
    const sidebar = vi.fn();
    const first = await runAppAction({ action: 'tab.close', args: {}, confirm: false }, { context: () => ctx, ports: () => ports(sidebar), toPlan });
    expect(first.ok).toBe(false);
    expect(first.text).toContain('confirm:true');
    expect(first.text).toContain('Close shell-2');
    expect(sidebar).not.toHaveBeenCalled();
    const second = await runAppAction({ action: 'tab.close', args: {}, confirm: true }, { context: () => ctx, ports: () => ports(sidebar), toPlan });
    expect(second.ok).toBe(true);
    expect(sidebar).toHaveBeenCalled();
  });

  describe('closing or interrupting a shell', () => {
    const ref = { worktreePath: '/w/a', mode: 'shell' as const, sessionId: '2' };
    const real = planFromModel([{ action: 'ui.sidebar', args: { show: false } }], ctx);
    const toPlan = (action: string) => (): Plan => ({ ...real, summary: 'Close shell-2', steps: [{ ...real.steps[0]!, action, args: {}, target: { kind: 'tab', ref } } as unknown as Plan['steps'][number]] });
    const run = (action: string, isBusy: () => Promise<boolean>) =>
      runAppAction({ action, args: {}, confirm: false }, { context: () => ctx, ports: () => ports(), toPlan: toPlan(action), isBusy });

    it.each(['tab.close', 'tab.interrupt'])('%s on a busy shell asks first', async (action) => {
      const isBusy = vi.fn(async () => true);
      const r = await run(action, isBusy);
      expect(isBusy).toHaveBeenCalledWith(ref);
      expect(r).toMatchObject({ ok: false, text: expect.stringMatching(/running something.*confirm:true/s) });
    });
    it('a check that fails counts as busy', async () => {
      expect((await run('tab.close', async () => { throw new Error('down'); })).text).toContain('confirm:true');
    });
    it('an idle shell is not asked about', async () => {
      expect((await run('tab.close', async () => false)).text).not.toContain('confirm:true');
    });
  });

  it('creating a Focus opens the New focus window, filled in, and creates nothing itself', async () => {
    const newFocus = vi.fn(); const focus = vi.fn();
    const p = { ...ports(), app: { ...ports().app!, newFocus, focus } };
    const c = { ...ctx, worktrees: [{ path: '/w/fix', name: 'fix' }] };
    for (const call of [
      { action: 'nav.newFocus', args: { name: 'Dashcam', worktrees: ['fix'] } },
      { action: 'focus.edit', args: { op: 'create', focus: null, name: 'Dashcam', worktrees: ['fix'] } },
    ]) {
      const r = await runAppAction({ ...call, confirm: false }, { context: () => c, ports: () => p });
      expect(r).toMatchObject({ ok: true, text: expect.stringMatching(/New focus window/) });
      expect(newFocus).toHaveBeenLastCalledWith('Dashcam', ['/w/fix']);
    }
    await runAppAction({ action: 'focus.edit', args: { op: 'create' }, confirm: false }, { context: () => c, ports: () => p });
    expect(newFocus).toHaveBeenLastCalledWith(null, []);
    expect(focus).not.toHaveBeenCalled();
  });

  it('closes Settings', async () => {
    const closeSettings = vi.fn();
    const r = await runAppAction({ action: 'settings.close', args: {}, confirm: false }, { context: () => ctx, ports: () => ({ ...ports(), app: { ...ports().app!, closeSettings } }) });
    expect(r).toEqual({ ok: true, text: 'Close Settings' });
    expect(closeSettings).toHaveBeenCalled();
  });

  it('a tab it opens is marked as an agent’s, so it starts without the person’s launch flags', async () => {
    const spawn = vi.fn(async (_input: unknown) => ({ tab: { worktreePath: '/w/fix', mode: 'claude' as const, sessionId: '2' } }));
    const c = { ...ctx, currentWorktree: '/w/fix', worktrees: [{ path: '/w/fix', name: 'fix' }] } as unknown as ParseContext;
    await runAppAction({ action: 'tab.open', args: { mode: 'claude' }, confirm: true }, { context: () => c, ports: () => ({ ...ports(), server: { spawn } as unknown as JarvisPorts['server'] }) });
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ mode: 'claude', worktreePath: '/w/fix', byAgent: true }));
  });
});
