import { describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/events/bus';
import { createAgentStatusStore } from '../../src/services/claudeStatusStore';

describe('claudeStatusStore', () => {
  it('stores status and emits a worktree.updated event with the per-session map', () => {
    const bus = createEventBus();
    const events: any[] = [];
    bus.on('worktrees', (e) => events.push(e));
    const store = createAgentStatusStore(bus, 'claudeStatus');

    store.set('/wt/a', 'working');
    expect(store.get('/wt/a')).toBe('working');
    expect(events).toContainEqual({
      type: 'worktree.updated',
      data: { path: '/wt/a', claudeStatus: 'working', claudeStatusById: { '1': 'working' } },
    });
  });

  it('clear() with no session resets every session to idle and emits', () => {
    const bus = createEventBus();
    const events: any[] = [];
    bus.on('worktrees', (e) => events.push(e));
    const store = createAgentStatusStore(bus, 'claudeStatus');

    store.set('/wt/a', 'working');
    store.set('/wt/a', 'waiting', '2');
    store.clear('/wt/a');
    expect(store.get('/wt/a')).toBe('idle');
    expect(events.at(-1)).toEqual({
      type: 'worktree.updated',
      data: { path: '/wt/a', claudeStatus: 'idle', claudeStatusById: { '1': 'idle', '2': 'idle' } },
    });
  });

  it('aggregates across sessions: any working wins, then any waiting', () => {
    const bus = createEventBus();
    const store = createAgentStatusStore(bus, 'claudeStatus');

    store.set('/wt/a', 'waiting', '1');
    store.set('/wt/a', 'working', '2');
    expect(store.get('/wt/a')).toBe('working');

    store.set('/wt/a', 'idle', '2');
    expect(store.get('/wt/a')).toBe('waiting');

    store.set('/wt/a', 'idle', '1');
    expect(store.get('/wt/a')).toBe('idle');
  });

  it('clear(path, sessionId) resets only that session', () => {
    const bus = createEventBus();
    const events: any[] = [];
    bus.on('worktrees', (e) => events.push(e));
    const store = createAgentStatusStore(bus, 'claudeStatus');

    store.set('/wt/a', 'working', '1');
    store.set('/wt/a', 'working', '2');
    store.clear('/wt/a', '2');
    expect(store.get('/wt/a')).toBe('working'); // session 1 still working
    expect(events.at(-1).data.claudeStatusById).toEqual({ '1': 'working', '2': 'idle' });
  });

  it('tracks whether a namespaced Shell agent is currently open', () => {
    const store = createAgentStatusStore(createEventBus(), 'claudeStatus');
    expect(store.active('/wt/a', 'shell:2')).toBe(false);
    store.set('/wt/a', 'waiting', 'shell:2');
    expect(store.active('/wt/a', 'shell:2')).toBe(true);
    // idle between turns is still open — only the launcher's exit report ends it
    store.set('/wt/a', 'idle', 'shell:2');
    expect(store.active('/wt/a', 'shell:2')).toBe(true);
    store.remove('/wt/a', 'shell:2');
    expect(store.active('/wt/a', 'shell:2')).toBe(false);
  });

  it('remove drops the session from the listing and announces it', () => {
    const bus = createEventBus();
    const store = createAgentStatusStore(bus, 'claudeStatus');
    const events: any[] = [];
    bus.on('worktrees', (e) => events.push(e));
    store.set('/wt/a', 'working', '1');
    store.set('/wt/a', 'idle', 'shell:2');
    store.remove('/wt/a', 'shell:2');
    expect(store.sessions('/wt/a')).toEqual({ '1': 'working' });
    expect(events.at(-1).data.claudeStatusById).toEqual({ '1': 'working' });
    const seen = events.length;
    store.remove('/wt/a', 'shell:2'); // already gone — nothing to announce
    expect(events).toHaveLength(seen);
  });
});

describe('claudeStatusStore.sessions', () => {
  it('returns the per-session map for the worktrees listing', () => {
    const bus = createEventBus();
    const store = createAgentStatusStore(bus, 'claudeStatus');
    store.set('/wt/a', 'working', '1');
    store.set('/wt/a', 'waiting', '2');
    expect(store.sessions('/wt/a')).toEqual({ '1': 'working', '2': 'waiting' });
    expect(store.sessions('/wt/none')).toEqual({});
  });
});

describe('createAgentStatusStore', () => {
  it('emits worktree.updated carrying the named field and its per-session map', () => {
    const bus = createEventBus();
    const events: any[] = [];
    bus.on('worktrees', (e) => events.push(e));
    const store = createAgentStatusStore(bus, 'opencodeStatus');

    store.set('/w', 'working');
    expect(events).toContainEqual({
      type: 'worktree.updated',
      data: { path: '/w', opencodeStatus: 'working', opencodeStatusById: { '1': 'working' } },
    });
    expect(store.get('/w')).toBe('working');
  });

  it('finishedAt: a turn that ends (working or waiting → idle), never an idle start or a settle', () => {
    let t = 1000;
    const store = createAgentStatusStore(createEventBus(), 'codexStatus', () => t);
    store.set('/wt/a', 'idle');
    expect(store.finishedAt('/wt/a', '1')).toBeNull();
    store.set('/wt/a', 'working');
    t = 2000;
    store.set('/wt/a', 'idle');
    expect(store.finishedAt('/wt/a', '1')).toBe(2000);
    t = 3000;
    store.set('/wt/a', 'working');
    store.settleStale(20_000, () => Infinity);
    expect(store.get('/wt/a')).toBe('working'); // only just started
    t = 24_000;
    store.settleStale(20_000, () => 5_000);
    expect(store.get('/wt/a')).toBe('working'); // still printing
    store.settleStale(20_000, () => 21_000);
    expect(store.get('/wt/a')).toBe('idle');
    expect(store.finishedAt('/wt/a', '1')).toBe(2000);
  });

  it('idle by silence is a guess: it goes back to working when the tab turns out busy, and is saved as working', () => {
    const store = createAgentStatusStore(createEventBus(), 'codexStatus', () => 100_000);
    store.restore('/w', '1', 'working', null);
    store.set('/w', 'idle', '2');
    store.settleStale(-1, () => 21_000);
    expect(store.settled('/w', '1')).toBe(true);
    expect(store.sessions('/w')).toEqual({ 1: 'idle', 2: 'idle' });
    expect(store.entries().find((e) => e.session === '1')!.status).toBe('working');
    store.unsettle(() => false);
    expect(store.sessions('/w')['1']).toBe('idle');
    store.unsettle(() => true);
    expect(store.sessions('/w')).toEqual({ 1: 'working', 2: 'idle' }); // 2 said it was idle
    expect(store.settled('/w', '1')).toBe(false);
    store.set('/w', 'idle', '1');
    store.unsettle(() => true);
    expect(store.sessions('/w')['1']).toBe('idle');
  });
});
