import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLastActivityTracker, IDLE_STOP_MS, portAccepts, startParkSweep } from './park.js';
import net from 'node:net';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A sweep over one running sandbox, last active at 0, with no live session. */
function startSweep(over: Partial<Parameters<typeof startParkSweep>[0]> & { stopImpl?: (slug: string) => Promise<void> } = {}) {
  const { stopImpl, ...opts } = over;
  const sandbox = {
    listRunning: vi.fn(async () => [{ slug: 'feat-x-abcd1234', worktreePath: '/wt/feat-x' }]),
    stop: vi.fn(stopImpl ?? (async () => {})),
  };
  const clock = { now: 0 };
  const stop = startParkSweep({
    sandbox: sandbox as any,
    lastActivity: () => 0,
    hasLiveSession: () => false,
    now: () => clock.now,
    intervalMs: 5 * 60 * 1000,
    ...opts,
  });
  return { sandbox, clock, stop };
}

describe('startParkSweep', () => {
  it('stops a running sandbox once activity has been idle past 2h with no live session', async () => {
    const { sandbox, clock, stop } = startSweep();

    clock.now = IDLE_STOP_MS + 1;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(sandbox.stop).toHaveBeenCalledTimes(1);
    expect(sandbox.stop).toHaveBeenCalledWith('feat-x-abcd1234');
    stop();
  });

  it('does not stop a sandbox whose worktree has recent activity', async () => {
    const { sandbox, clock, stop } = startSweep();

    clock.now = 60 * 60 * 1000; // 1h idle — under the 2h threshold
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(sandbox.stop).not.toHaveBeenCalled();
    stop();
  });

  it('never stops a worktree with a live session, no matter how stale its recorded activity is', async () => {
    const { sandbox, clock, stop } = startSweep({ hasLiveSession: () => true }); // an attached terminal

    clock.now = IDLE_STOP_MS * 10;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(sandbox.stop).not.toHaveBeenCalled();
    stop();
  });

  it('does not stop a just-created worktree the first time it is swept (creation counts as activity)', async () => {
    const { sandbox, clock, stop } = startSweep({ lastActivity: () => null }); // never recorded

    // First sight seeds an internal "first seen" timestamp; a container
    // seen for the first time is never parked on that same tick.
    clock.now = 5 * 60 * 1000;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(sandbox.stop).not.toHaveBeenCalled();

    // ...but it isn't protected forever: if nothing ever records real
    // activity for it, the clock runs from first sight and it does
    // eventually park once genuinely idle past the threshold.
    clock.now = IDLE_STOP_MS + 10 * 60 * 1000;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(sandbox.stop).toHaveBeenCalledTimes(1);

    stop();
  });

  it('swallows a stop() failure and keeps sweeping on the next tick', async () => {
    let callCount = 0;
    const { sandbox, clock, stop } = startSweep({
      stopImpl: async () => {
        callCount++;
        if (callCount === 1) throw new Error('runtime unavailable');
      },
    });

    clock.now = IDLE_STOP_MS + 1;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000); // first attempt throws
    expect(sandbox.stop).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000); // sweep is still alive
    expect(sandbox.stop).toHaveBeenCalledTimes(2);

    stop();
  });

  it('the returned stop function clears the interval so no further ticks run', async () => {
    const { sandbox, clock, stop } = startSweep();

    stop();
    clock.now = IDLE_STOP_MS + 1;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

    expect(sandbox.stop).not.toHaveBeenCalled();
  });
});

describe('createLastActivityTracker', () => {
  it('returns null for a path that was never touched', () => {
    const tracker = createLastActivityTracker();
    expect(tracker.get('/wt/never')).toBeNull();
  });

  it('touch records the current time, forget clears it back to null', () => {
    let now = 0;
    const tracker = createLastActivityTracker({ now: () => now });
    now = 12_345;
    tracker.touch('/wt/a');
    expect(tracker.get('/wt/a')).toBe(12_345);

    tracker.forget('/wt/a');
    expect(tracker.get('/wt/a')).toBeNull();
  });
});

describe('startParkSweep with a server still up inside', () => {
  it('never stops a container whose published port accepts connections, even past the idle limit', async () => {
    let serving = true;
    const { sandbox, clock, stop } = startSweep({ isServing: async () => serving });
    clock.now = IDLE_STOP_MS + 1;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(sandbox.stop).not.toHaveBeenCalled();
    // The server goes away; the next sweep parks it.
    serving = false;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(sandbox.stop).toHaveBeenCalledWith('feat-x-abcd1234');
    stop();
  });
});

describe('portAccepts', () => {
  it('true for a listening port, false for a closed one', async () => {
    vi.useRealTimers();
    const srv = net.createServer();
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    expect(await portAccepts(port)).toBe(true);
    await new Promise<void>((r) => srv.close(() => r()));
    expect(await portAccepts(port)).toBe(false);
  });
});
