import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../events/bus.js';
import { createAntigravityReports, readReport, REPORT_SETTLE_MS } from './antigravityStatus.js';
import { createAgentStatusStore } from './claudeStatusStore.js';
import { antigravityKey, shellKey } from './terminalManager.js';

// As agy 1.6.2 prints them (recorded), with either ending.
const osc = (pairs: string, end = '\x1b\\') => `\x1b]7501;${pairs}${end}`;
const say = (state: string) => osc(`state=${state}:app=antigravity:msg=VGFzayBjb21wbGV0ZQ==`);

describe('readReport', () => {
  it('takes the last report among ordinary output', () => {
    expect(readReport(`a${say('working')}b\x1b[2K${osc('state=blocked:kind=permission:app=antigravity', '\x07')}c`)).toEqual({ state: 'blocked', rest: '' });
    expect(readReport('plain \x1b[1m text')).toEqual({ state: null, rest: '' });
  });

  it('ignores another program’s, one part of a job, and states it doesn’t know', () => {
    for (const s of [osc('state=working:app=make'), osc('state=working'), osc('state=done:app=antigravity:id=build/test'), osc('state=napping:app=antigravity'), osc('?')]) expect(readReport(s).state).toBeNull();
  });

  it('cut anywhere, it is put together again', () => {
    const whole = `x${say('done')}y`;
    for (let i = 1; i < whole.length; i++) {
      const a = readReport(whole.slice(0, i));
      const b = readReport(a.rest + whole.slice(i));
      expect(a.state ?? b.state, `cut at ${i}`).toBe('done');
    }
  });

  it('a report that never ends is let go', () => {
    expect(readReport(`\x1b]7501;state=${'x'.repeat(5000)}`)).toEqual({ state: null, rest: '' });
  });
});

describe('a tab’s status from its reports', () => {
  const key = antigravityKey('/w', '1');
  let store: ReturnType<typeof createAgentStatusStore>;
  let onTurn: ReturnType<typeof vi.fn>;
  let reports: ReturnType<typeof createAntigravityReports>;
  beforeEach(() => {
    vi.useFakeTimers();
    store = createAgentStatusStore(createEventBus(), 'antigravityStatus');
    onTurn = vi.fn();
    reports = createAntigravityReports({ store, onTurn });
  });
  afterEach(() => { vi.useRealTimers(); });
  const out = (text: string, k = key) => { reports.output(k, text); vi.advanceTimersByTime(REPORT_SETTLE_MS); };
  const now = () => store.sessions('/w')['1'];

  it('working, needs you, working, finished', () => {
    out(say('idle')); expect(now()).toBe('idle');
    out(say('working')); expect(now()).toBe('working');
    out(osc('state=blocked:kind=permission:app=antigravity')); expect(now()).toBe('waiting');
    out(say('working')); expect(now()).toBe('working');
    expect(store.finishedAt('/w', '1')).toBeNull();
    out(say('done')); expect(now()).toBe('idle');
    expect(store.finishedAt('/w', '1')).not.toBeNull();
    expect(onTurn.mock.calls).toEqual([[key, 'ready'], [key, 'started'], [key, 'ended']]);
  });

  it('agy in a finished Run terminal does not speak for Shell 1', () => {
    store.set('/w', 'working', 'shell:1');
    out(say('done'), '/w\0run');
    expect(store.sessions('/w')['shell:1']).toBe('working');
    expect(onTurn).not.toHaveBeenCalled();
  });

  it('the finish is told once, though agy repeats it when it names the chat', () => {
    out(say('working')); out(say('done'));
    const at = store.finishedAt('/w', '1');
    vi.advanceTimersByTime(5_000);
    out(say('done')); out(say('idle'));
    expect(store.finishedAt('/w', '1')).toBe(at);
    expect(onTurn).toHaveBeenCalledTimes(2);
  });

  it('Esc ends the turn without a finish; an error is one', () => {
    out(say('working')); out(say('idle'));
    expect(now()).toBe('idle'); expect(store.finishedAt('/w', '1')).toBeNull();
    out(say('working')); out(say('error'));
    expect(now()).toBe('idle'); expect(store.finishedAt('/w', '1')).not.toBeNull();
  });

  it('the "sign in required" it flashes at every start is not "needs you"; one that stays is', () => {
    const auth = osc('state=blocked:kind=auth:app=antigravity');
    reports.output(key, auth); vi.advanceTimersByTime(30);
    out(say('idle')); expect(now()).toBe('idle');
    out(auth); expect(now()).toBe('waiting');
  });

  it('output replayed after a restart is only its last word, and no new finish', () => {
    store.restore('/w', '1', 'idle', 1_000);
    for (const s of ['working', 'done', 'idle', 'working', 'done']) reports.output(key, say(s));
    vi.advanceTimersByTime(REPORT_SETTLE_MS);
    expect(now()).toBe('idle'); expect(store.finishedAt('/w', '1')).toBe(1_000);
    expect(onTurn).not.toHaveBeenCalled();
  });

  it('a Shell counts only while our launcher has agy open in it', () => {
    const sh = shellKey('/w', '3');
    out(say('working'), sh); expect(store.sessions('/w')).toEqual({});
    store.set('/w', 'idle', 'shell:3');
    out(say('working'), sh); expect(store.sessions('/w')).toEqual({ 'shell:3': 'working' });
  });

  it('a report still settling when the tab ends says nothing', () => {
    reports.output(key, say('working')); reports.forget(key); vi.advanceTimersByTime(1_000);
    expect(now()).toBeUndefined();
  });
});
