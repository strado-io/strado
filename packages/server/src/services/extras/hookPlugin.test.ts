// The plugin as it is installed, called the way OpenCode 1, OpenCode 2 and Pi
// were seen to call it.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installHookPlugin, listFile, refreshHookPlugin, type PluginAgent } from './hookPlugin.js';

let home: string;
beforeEach(async () => { home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hook-plugin-'))); });
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(agent: PluginAgent, v2: boolean, hooks: unknown[]): Promise<any> {
  await installHookPlugin(home, agent, v2);
  await fs.writeFile(listFile(home, agent), JSON.stringify({ hooks }));
  // A copy with an ending Node takes for a module, beside the list.
  const copy = path.join(path.dirname(listFile(home, agent)), 'copy.mjs');
  await fs.copyFile(listFile(home, agent).replace(/json$/, 'js'), copy);
  return import(/* @vite-ignore */ pathToFileURL(copy).href);
}
const log = () => path.join(home, 'log');
const note = `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>require("fs").appendFileSync(process.argv[1],s+"\\n"))' `;
const noted = async (n: number): Promise<any[]> => vi.waitFor(async () => {
  const lines = (await fs.readFile(log(), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  if (lines.length < n) throw new Error('not yet');
  return lines;
}, 5000);
const all = (...moments: string[]) => moments.map((moment) => ({ moment, command: note + log() }));

it('Pi: runs the commands with JSON on stdin, and exit code 2 stops a tool', async () => {
  const { default: extension } = await load('pi', false, [
    ...all('start', 'after-tool', 'finish'), { moment: 'before-tool', tools: 'shell', command: 'echo not now >&2; exit 2' }, { moment: 'before-tool', command: 'exit 1' }, { moment: 'before-tool', command: '/no/such/thing' },
  ]);
  const on: Record<string, (e: unknown, ctx: unknown) => unknown> = {};
  extension({ on: (name: string, f: never) => { on[name] = f; } });
  const ctx = { cwd: home, sessionManager: { getSessionId: () => 's1' } };
  on.session_start!({ reason: 'reload' }, ctx);
  on.session_start!({ reason: 'startup' }, ctx);
  expect(await noted(1)).toEqual([{ hook_event_name: 'SessionStart', session_id: 's1', cwd: home }]);
  expect(await on.tool_call!({ toolName: 'bash', input: { command: 'ls' } }, ctx)).toEqual({ block: true, reason: 'not now' });
  expect(await on.tool_call!({ toolName: 'read', input: {} }, ctx)).toBeUndefined();
  await on.tool_result!({ toolName: 'edit', input: { path: 'a' }, content: 'ok' }, ctx);
  expect((await noted(2))[1]).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'edit', tool_input: { path: 'a' }, tool_response: 'ok' });
  on.agent_settled!({ aborted: true }, ctx);
  on.agent_settled!({}, ctx);
  expect((await noted(3)).map((x) => x.hook_event_name)).toEqual(['SessionStart', 'PostToolUse', 'Stop']);
});

it('a command that is stopped, or a broken list, lets the tool go on', async () => {
  const { default: extension } = await load('pi', false, [{ moment: 'before-tool', command: 'sleep 30' }]);
  const on: Record<string, (e: unknown, ctx: unknown) => unknown> = {};
  extension({ on: (name: string, f: never) => { on[name] = f; } });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  expect(await on.tool_call!({ toolName: 'bash', input: {} }, { cwd: home, signal: stop.signal })).toBeUndefined();
  await fs.writeFile(listFile(home, 'pi'), '{');
  expect(await on.tool_call!({ toolName: 'bash', input: {} }, { cwd: home })).toBeUndefined();
}, 10_000);

it('OpenCode 1: a session starts with its first message, and a helper agent is not one', async () => {
  const module = await load('opencode', false, all('start', 'message', 'finish'));
  expect(Object.values(module).every((x) => typeof x === 'function')).toBe(true);
  const get = async ({ path: { id } }: any) => ({ data: { id, ...(id === 'child' ? { parentID: 'main' } : {}) } });
  const h = await module.StradoHooks({ client: { session: { get } }, directory: home });
  const say = (sessionID: string) => h['chat.message']({ sessionID }, { parts: [{ type: 'text', text: 'hi' }] });
  const idle = (sessionID: string) => h.event({ event: { type: 'session.idle', properties: { sessionID } } });
  await say('main');
  expect((await noted(2)).map((x) => x.hook_event_name).sort()).toEqual(['SessionStart', 'UserPromptSubmit']);
  await say('child'); await idle('child'); await idle('main');
  expect((await noted(3))[2]).toMatchObject({ hook_event_name: 'Stop', session_id: 'main' });
});

it('OpenCode 2: blocks by throwing the reason', async () => {
  const { default: plugin } = await load('opencode', true, [{ moment: 'before-tool', tools: 'edit', command: 'echo no >&2; exit 2' }, ...all('permission')]);
  expect(plugin).toMatchObject({ id: 'strado-hooks' });
  const hooks: Record<string, (e: unknown) => unknown> = {};
  const hook = async (name: string, f: never) => { hooks[name] = f; };
  async function* subscribe() {
    yield { type: 'permission.asked', location: { directory: '/elsewhere' }, data: { sessionID: 'x', action: 'edit' } };
    yield { type: 'permission.asked', location: { directory: home }, data: { sessionID: 'y', action: 'edit' } };
  }
  const stop = await plugin.setup({ location: { directory: home }, session: { hook, get: async () => ({}) }, tool: { hook }, event: { subscribe } });
  await expect(hooks['execute.before']!({ tool: 'write', input: {} })).rejects.toThrow('no');
  await hooks['execute.before']!({ tool: 'shell', input: {} });
  expect(await noted(1)).toMatchObject([{ session_id: 'y', tool_name: 'edit' }]);
  stop();
});

it('is brought up to date only where it is in use', async () => {
  const file = listFile(home, 'opencode').replace(/json$/, 'js');
  await refreshHookPlugin(home, 'opencode', async () => true);
  await expect(fs.access(file)).rejects.toThrow();
  await installHookPlugin(home, 'opencode', false);
  await refreshHookPlugin(home, 'opencode', async () => true);
  expect(await fs.readFile(file, 'utf8')).toContain('export default {');
});
