import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../events/bus.js';
import { createAgentStatusStore } from './claudeStatusStore.js';
import { claudeAtEmptyPrompt, createStatusKeeper } from './statusKeeper.js';
import { antigravityKey, claudeKey, codexKey, shellKey } from './terminalManager.js';

const RULE = '\x1b[38;5;244m' + '─'.repeat(60);
const screen = (box: string, footer = '  Opus · repo\r\n  ⏵⏵ auto mode on (shift+tab to cycle)') =>
  `\x1b[38;5;231m⏺\x1b[1CDone.\r\n\r\n${RULE}\r\n\x1b[0m❯ ${box}\r\n${RULE}\r\n${footer}\x1b[3A`;

describe('claudeAtEmptyPrompt: only a screen that is safe to type into', () => {
  it('an empty box, or one showing only a dim suggestion', () => {
    expect(claudeAtEmptyPrompt(screen(''))).toBe(true);
    expect(claudeAtEmptyPrompt(screen('\x1b[2msay hi back to Claude 1'))).toBe(true);
  });
  it.each([
    ['your own unsent text', screen('\x1b[38;5;231mhalf a tho')],
    ['a turn still running', screen('', '  esc to interrupt')],
    ['a permission question', `Do you want to proceed?\r\n${RULE}\r\n❯ 1. Yes\r\n  2. No\r\n${RULE}`],
    ['an old prompt above a question', `${screen('')}\r\n${'line\r\n'.repeat(12)}Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No`],
    ['nothing', ''],
  ])('never with %s', (_n, s) => { expect(claudeAtEmptyPrompt(s)).toBe(false); });
});

describe('statusKeeper: statuses survive a server restart', () => {
  let dir: string; let t: number; let live: Set<string>; let screens: Map<string, string>; let quiet: number; let onIdle: ReturnType<typeof vi.fn>;
  const boot = () => {
    const bus = createEventBus();
    const now = () => t;
    const stores = {
      claude: createAgentStatusStore(bus, 'claudeStatus', now), codex: createAgentStatusStore(bus, 'codexStatus', now),
      opencode: createAgentStatusStore(bus, 'opencodeStatus', now), pi: createAgentStatusStore(bus, 'piStatus', now), antigravity: createAgentStatusStore(bus, 'antigravityStatus', now),
    };
    const keeper = createStatusKeeper({ file: path.join(dir, 's.json'), stores, bus, now, liveKeys: () => [...live], snapshot: (k) => screens.get(k) ?? '', quiet: () => quiet, onIdle });
    keeper.restore();
    return { stores, keeper };
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-')); t = 1_000_000; quiet = Infinity; screens = new Map(); onIdle = vi.fn();
    live = new Set([claudeKey('/w', '1'), claudeKey('/w', '2'), codexKey('/w', '1'), shellKey('/w', '3')]);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('brings back what each running tab was doing, and when it finished; tabs that are gone stay gone', () => {
    const a = boot();
    a.stores.claude.set('/w', 'working', '1');
    a.stores.claude.set('/w', 'waiting', '2');
    a.stores.claude.set('/w', 'working', '9'); // not running after the restart
    a.stores.codex.set('/w', 'working', '1'); a.stores.codex.set('/w', 'idle', '1');
    a.stores.claude.set('/w', 'idle', 'shell:3');
    a.keeper.flush();
    t += 5_000;
    const b = boot();
    expect(b.stores.claude.sessions('/w')).toEqual({ '1': 'working', '2': 'waiting', 'shell:3': 'idle' });
    expect(b.stores.codex.sessions('/w')).toEqual({ '1': 'idle' });
    expect(b.stores.codex.finishedAt('/w', '1')).toBe(1_000_000);
  });

  it('what a tab has already said since the restart is newer than the file; when it last finished still comes back', () => {
    live.add(antigravityKey('/w', '1'));
    const a = boot();
    a.stores.antigravity.set('/w', 'working', '1'); a.stores.antigravity.set('/w', 'idle', '1'); a.stores.antigravity.set('/w', 'working', '1');
    a.keeper.flush();
    const bus = createEventBus();
    const store = () => createAgentStatusStore(bus, 'antigravityStatus', () => t);
    const stores = { claude: store(), codex: store(), opencode: store(), pi: store(), antigravity: store() };
    stores.antigravity.set('/w', 'waiting', '1');
    createStatusKeeper({ file: path.join(dir, 's.json'), stores, bus, liveKeys: () => [...live], snapshot: () => '', quiet: () => quiet, onIdle }).restore();
    expect(stores.antigravity.sessions('/w')).toEqual({ '1': 'waiting' });
    expect(stores.antigravity.finishedAt('/w', '1')).toBe(1_000_000);
  });

  it('a Claude is called free only once its screen shows an empty prompt', () => {
    const a = boot();
    a.stores.claude.set('/w', 'idle', '1');
    a.keeper.flush();
    const b = boot();
    const k = claudeKey('/w', '1');
    expect(b.stores.claude.sessions('/w')['1']).toBeUndefined(); // saved as free, not trusted yet
    screens.set(k, screen(''));
    b.keeper.tick();
    expect(b.stores.claude.sessions('/w')['1']).toBeUndefined(); // too soon after the restart
    t += 21_000;
    screens.set(k, 'Do you want to proceed?\r\n❯ 1. Yes');
    b.keeper.tick();
    expect(b.stores.claude.sessions('/w')['1']).toBeUndefined();
    quiet = 1_000; screens.set(k, screen(''));
    b.keeper.tick();
    expect(b.stores.claude.sessions('/w')['1']).toBeUndefined(); // still printing
    quiet = 30_000;
    b.keeper.tick();
    expect(b.stores.claude.sessions('/w')['1']).toBe('idle');
    expect(onIdle.mock.calls).toEqual([[k]]);
    b.keeper.tick();
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('a turn that ended while the server was down settles; a hook that speaks first wins', () => {
    const a = boot();
    a.stores.claude.set('/w', 'working', '1'); a.stores.claude.set('/w', 'working', '2');
    a.keeper.flush();
    const b = boot();
    for (const id of ['1', '2']) screens.set(claudeKey('/w', id), screen(''));
    b.stores.claude.set('/w', 'working', '2'); // its own hook, after the restart
    t += 21_000;
    b.keeper.tick();
    expect(b.stores.claude.sessions('/w')).toEqual({ '1': 'idle', '2': 'working' });
    expect(b.stores.claude.finishedAt('/w', '1')).toBe(t);
  });

  it('saves by itself soon after a change; a damaged file is an empty start', async () => {
    const a = boot();
    a.stores.codex.set('/w', 'working', '1');
    await vi.waitFor(() => expect(fs.readFileSync(path.join(dir, 's.json'), 'utf8')).toContain('working'), { timeout: 3000 });
    fs.writeFileSync(path.join(dir, 's.json'), '{oops');
    expect(boot().stores.codex.sessions('/w')).toEqual({});
  });
});
