import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addHook, editHook, removeHook } from './hookChange.js';
import { listExtras } from './index.js';
import type { AgentHook, NewHook } from './types.js';

let home: string;
beforeEach(async () => { home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hook-change-'))); });
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

let v2 = true;
const ctx = () => ({ home, opencode2: async () => v2 });
const at = (rel: string) => path.join(home, rel);
const put = async (rel: string, text: string) => { await fs.mkdir(path.dirname(at(rel)), { recursive: true }); await fs.writeFile(at(rel), text); };
const get = (rel: string) => fs.readFile(at(rel), 'utf8');
const there = (rel: string) => fs.access(at(rel)).then(() => true, () => false);
const hooks = async () => (await listExtras({ home })).hooks;
const named = async (command: string): Promise<AgentHook> => { const h = (await hooks()).find((x) => x.command === command); if (!h) throw new Error(`no ${command}`); return h; };
const add = (body: NewHook) => addHook(ctx(), body);
const CLAUDE = '.claude/settings.json', CODEX = '.codex/hooks.json', TOML = '.codex/config.toml';
const OC = '.config/opencode/plugin/strado-hooks', PI = '.pi/agent/extensions/strado-hooks';
const APPROVE = 'Codex skips it until you approve it. Type /hooks in Codex.';

describe('adding', () => {
  it('writes each agent’s own form, and lists what it wrote', async () => {
    const { results } = await add({ moment: 'before-tool', tools: 'edit', command: ' check.sh ', agents: ['claude', 'codex', 'opencode', 'pi'] });
    expect(results).toEqual([
      { agent: 'claude', ok: true }, { agent: 'codex', ok: true, note: APPROVE },
      { agent: 'opencode', ok: true, note: 'If OpenCode is open, close it and start it again for this to work.' },
      { agent: 'pi', ok: true, note: 'If Pi is open, close it and start it again for this to work.' },
    ]);
    expect(JSON.parse(await get(CLAUDE))).toEqual({ hooks: { PreToolUse: [{ matcher: 'Edit|Write|NotebookEdit', hooks: [{ type: 'command', command: 'check.sh' }] }] } });
    expect(JSON.parse(await get(CODEX))).toEqual({ hooks: { PreToolUse: [{ matcher: 'apply_patch', hooks: [{ type: 'command', command: 'check.sh' }] }] } });
    expect(JSON.parse(await get(`${OC}.json`))).toEqual({ hooks: [{ moment: 'before-tool', tools: 'edit', command: 'check.sh' }] });
    const all = await listExtras({ home });
    expect(all.hooks.map((h) => [h.agent, h.event, h.moment, h.tools, h.editable, h.owner, h.waiting])).toEqual([
      ['claude', 'PreToolUse', 'before-tool', 'edit', true, 'you', undefined], ['codex', 'PreToolUse', 'before-tool', 'edit', true, 'you', APPROVE],
      ['opencode', 'PreToolUse', 'before-tool', 'edit', true, 'you', undefined], ['pi', 'PreToolUse', 'before-tool', 'edit', true, 'you', undefined],
    ]);
    expect(all.plugins).toEqual([]);
    expect(await there(TOML)).toBe(false);
  });

  it('keeps every other byte of the settings, and the permissions', async () => {
    const before = '{\n    "model": "x",   "env": {"A":"1"},\n    "hooks": {\n        "Stop": [ {"hooks": [{ "type":"command","command":"mine" }]} ]\n    },\n    "z": [1,\n2]\n}\n';
    await put(CLAUDE, before);
    await fs.chmod(at(CLAUDE), 0o640);
    await add({ moment: 'finish', command: 'say done', agents: ['claude'] });
    const after = await get(CLAUDE);
    expect(after.startsWith(before.slice(0, before.indexOf('}]} ]') + 3))).toBe(true);
    expect(after.endsWith(before.slice(before.indexOf('\n    },\n    "z"')))).toBe(true);
    expect(JSON.parse(after).hooks.Stop).toHaveLength(2);
    expect((await fs.stat(at(CLAUDE))).mode & 0o777).toBe(0o640);
    await removeHook(ctx(), (await named('say done')).id);
    expect(await get(CLAUDE)).toBe(before);
  });

  it('refuses a file with a mistake in it, without quoting it, while the others go on', async () => {
    await put(CLAUDE, '{ "token": hunter2');
    const { results } = await add({ moment: 'start', command: 'x', agents: ['claude', 'pi'] });
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(results[0]!.error).toBe('~/.claude/settings.json isn\'t valid JSON. Fix it first, then try again.');
    expect(await get(CLAUDE)).toBe('{ "token": hunter2');
    await put(CLAUDE, '{ "hooks": { "Stop": "odd" } }');
    expect((await add({ moment: 'finish', command: 'x', agents: ['claude'] })).results[0]!.ok).toBe(false);
  });

  it('says so instead of adding the same one twice', async () => {
    const body: NewHook = { moment: 'before-tool', tools: 'shell', command: 'x', agents: ['claude', 'codex', 'opencode'] };
    await add(body);
    const { results } = await add(body);
    expect(results.map((r) => r.note)).toEqual(['Claude already has this hook.', `Codex already has this hook. ${APPROVE}`, 'OpenCode already has this hook.']);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await hooks()).toHaveLength(3);
    await add({ ...body, tools: 'any' });
    expect(await hooks()).toHaveLength(6);
  });

  it('refuses a moment an agent doesn’t have', async () => {
    const { results } = await add({ moment: 'end', command: 'x', agents: ['opencode', 'claude', 'codex'] });
    expect(results.map((r) => r.error)).toEqual(['OpenCode can’t run a hook when a session ends.', undefined, undefined]);
    expect(await there(`${OC}.js`)).toBe(false);
    expect(JSON.parse(await get(CODEX)).hooks.SessionEnd[0].hooks[0].timeout).toBe(3);
  });

  it('refuses nothing, and Strado’s own', async () => {
    await expect(add({ moment: 'finish', command: '  ', agents: ['claude'] })).rejects.toThrow('Type the command');
    await expect(add({ moment: 'finish', command: 'node claude-status-hook.mjs', agents: ['claude'] })).rejects.toThrow('Strado’s own');
  });

  it('copies a hidden command without showing it', async () => {
    await put(CLAUDE, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'curl --token hunter2' }] }] } }));
    const [h] = await hooks();
    expect(h).toMatchObject({ masked: true, editable: true, command: 'curl --token ***' });
    const answer = await add({ moment: 'finish', copy: h!.id, agents: ['codex', 'pi'] });
    expect(JSON.stringify(answer)).not.toContain('hunter2');
    expect(await get(CODEX)).toContain('curl --token hunter2');
    expect(await get(`${PI}.json`)).toContain('curl --token hunter2');
    expect(JSON.stringify(await hooks())).not.toContain('hunter2');
    expect((await editHook(ctx(), h!.id, { command: 'curl --token ***' })).results[0]).toMatchObject({ ok: false });
    expect(await get(CLAUDE)).toContain('hunter2');
  });

  it('says when an agent’s hooks are all turned off', async () => {
    await put(CLAUDE, '{"disableAllHooks":true}');
    await put(TOML, '[features]\nhooks = false\n');
    const { results } = await add({ moment: 'finish', command: 'x', agents: ['claude', 'codex'] });
    expect(results.map((r) => r.note)).toEqual([expect.stringContaining('disableAllHooks'), expect.stringContaining('turned off in its config.toml')]);
  });
});

describe('changing and removing', () => {
  it('leaves alone what isn’t the person’s own', async () => {
    const run = (command: string, over = {}) => ({ hooks: [{ type: 'command', command, ...over }] });
    await put(CLAUDE, JSON.stringify({ hooks: { Stop: [run('node claude-status-hook.mjs'), run('a', { args: ['b'] }), { hooks: [{ type: 'prompt', prompt: 'p' }] }] } }));
    const project = at('project');
    await put('project/.claude/settings.json', JSON.stringify({ hooks: { Stop: [run('theirs')] } }));
    await put('project/.claude/settings.local.json', JSON.stringify({ hooks: { Stop: [run('local')] } }));
    const all = (await listExtras({ home, worktree: project })).hooks;
    expect(all).toHaveLength(5);
    for (const h of all) {
      expect(h.editable).toBeUndefined();
      await expect(removeHook(ctx(), h.id)).rejects.toThrow('isn’t there any more');
      await expect(editHook(ctx(), h.id, { command: 'x' })).rejects.toThrow('isn’t there any more');
    }
  });

  it('gives a hook that shares its tools a group of its own when they change', async () => {
    await put(CLAUDE, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'one', timeout: 5 }, { type: 'command', command: 'two' }] }] } }, null, 2));
    expect((await editHook(ctx(), (await named('one')).id, { command: 'uno', tools: 'any' })).results).toEqual([{ agent: 'claude', ok: true }]);
    expect(JSON.parse(await get(CLAUDE)).hooks.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [{ type: 'command', command: 'two' }] }, { hooks: [{ type: 'command', command: 'uno', timeout: 5 }] }]);
    await editHook(ctx(), (await named('uno')).id, { command: 'uno', tools: 'edit' });
    expect((await named('uno')).tools).toBe('edit');
  });

  it('keeps a matcher of the person’s own, and doesn’t make two the same', async () => {
    await put(CLAUDE, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'mcp__x', hooks: [{ type: 'command', command: 'one' }] }, { hooks: [{ type: 'command', command: 'two' }] }] } }));
    const one = await named('one');
    expect(one.tools).toBeUndefined();
    await editHook(ctx(), one.id, { command: 'two' });
    expect(JSON.parse(await get(CLAUDE)).hooks.PreToolUse[0]).toEqual({ matcher: 'mcp__x', hooks: [{ type: 'command', command: 'two' }] });
    const before = await get(CLAUDE);
    const mine = (await hooks()).find((h) => h.matcher)!;
    expect((await editHook(ctx(), mine.id, { command: 'two', tools: 'any' })).results[0]!.note).toContain('already has a hook like that');
    expect(await get(CLAUDE)).toBe(before);
  });

  it('an id from an old list never reaches the hook that moved there', async () => {
    await add({ moment: 'finish', command: 'one', agents: ['claude'] });
    await add({ moment: 'finish', command: 'two', agents: ['claude'] });
    const { id } = await named('one');
    await removeHook(ctx(), id);
    await expect(removeHook(ctx(), id)).rejects.toThrow('isn’t there any more');
    expect((await hooks()).map((h) => h.command)).toEqual(['two']);
  });

  it('OpenCode and Pi: changes the list, and takes the plugin away with the last one', async () => {
    for (const [agent, base] of [['opencode', OC], ['pi', PI]] as const) {
      await add({ moment: 'before-tool', command: 'one', agents: [agent] });
      await add({ moment: 'finish', command: 'two', agents: [agent] });
      await editHook(ctx(), (await named('one')).id, { command: 'uno', tools: 'shell' });
      expect(JSON.parse(await get(`${base}.json`)).hooks).toEqual([{ moment: 'before-tool', tools: 'shell', command: 'uno' }, { moment: 'finish', command: 'two' }]);
      await removeHook(ctx(), (await named('uno')).id);
      expect(await there(`${base}.js`)).toBe(true);
      await removeHook(ctx(), (await named('two')).id);
      expect([await there(`${base}.js`), await there(`${base}.json`)]).toEqual([false, false]);
    }
  });

  it('never replaces a plugin of the person’s with the same name', async () => {
    await put(`${OC}.js`, '// mine');
    expect((await add({ moment: 'finish', command: 'x', agents: ['opencode'] })).results[0]!.ok).toBe(false);
    expect(await get(`${OC}.js`)).toBe('// mine');
  });

  it('OpenCode 1 gets nothing it could stumble on', async () => {
    v2 = false;
    try { await add({ moment: 'finish', command: 'x', agents: ['opencode'] }); } finally { v2 = true; }
    expect((await get(`${OC}.js`)).match(/^export .*/gm)).toEqual(['export const StradoHooks = opencode1;']);
    await add({ moment: 'start', command: 'x', agents: ['opencode'] });
    expect((await get(`${OC}.js`)).match(/^export .*/gm)).toEqual(["export default { id: 'strado-hooks', server: opencode1, setup };"]);
  });
});

describe('Codex’s approvals', () => {
  // The hashes `codex app-server` 0.179.0 gave for these.
  const A = 'sha256:c75a850480544f28d4a0e3e73be3b2659a93058c0746b3a82ad494187e86ecbc';
  const END = 'sha256:d6a0dae9f68e6e73372b552b9bd47a6bd89f61410abf8c6cc51e8d46d3e9fa71';
  const run = (...commands: string[]) => ({ hooks: commands.map((command) => ({ type: 'command', command })) });
  const state = (...rows: [string, string][]) => rows.map(([place, line]) => `[hooks.state."${at(CODEX)}:${place}"]\n${line}\n`).join('');
  const setUp = async (groups: object[], ...rows: [string, string][]) => { await put(CODEX, JSON.stringify({ hooks: { Stop: groups } })); await put(TOML, state(...rows)); };

  it('never touches the record, and a change needs a new approval', async () => {
    await setUp([run('a')], ['stop:0:0', `trusted_hash = "${A}"`]);
    const before = await get(TOML);
    expect((await named('a')).waiting).toBeUndefined();
    expect((await editHook(ctx(), (await named('a')).id, { command: 'b' })).results).toEqual([{ agent: 'codex', ok: true, note: APPROVE }]);
    expect((await named('b')).waiting).toBe(APPROVE);
    expect(await get(TOML)).toBe(before);
  });

  it('removing one leaves the others where they were approved', async () => {
    await setUp([run('a'), run('echo end')], ['stop:0:0', `trusted_hash = "${A}"`], ['stop:1:0', `trusted_hash = "${END}"`]);
    expect((await removeHook(ctx(), (await named('a')).id)).results).toEqual([{ agent: 'codex', ok: true }]);
    expect(JSON.parse(await get(CODEX)).hooks.Stop[0]).toEqual({ hooks: [] });
    expect((await named('echo end')).waiting).toBeUndefined();
    // Nor does a new one take over a place that was turned off.
    await setUp([], ['stop:0:0', 'enabled = false']);
    await add({ moment: 'finish', command: 'new', agents: ['codex'] });
    expect((await named('new')).waiting).toBe(APPROVE);
  });

  it('says when hooks in the same group have to move', async () => {
    await setUp([run('a', 'echo end')], ['stop:0:0', `trusted_hash = "${A}"`], ['stop:0:1', `trusted_hash = "${END}"`]);
    expect((await removeHook(ctx(), (await named('a')).id)).results[0]!.note).toContain('approve them again');
    expect((await named('echo end')).waiting).toBe(APPROVE);
  });

  const toml = '# mine\nmodel = "x"\n\n[[hooks.PreToolUse]]\nmatcher = "Bash" # only this\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "one"\ntimeout = 5\n\n[[hooks.PreToolUse]]\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = \'two\'\n\n# last\n[tui]\ntheme = "y"\n';
  it('changes one in config.toml where it is', async () => {
    await put(TOML, toml);
    await editHook(ctx(), (await named('one')).id, { command: 'say "hi"', tools: 'any' });
    expect(await get(TOML)).toBe(toml.replace('matcher = "Bash" # only this\n', '').replace('"one"', '"say \\"hi\\""'));
    await editHook(ctx(), (await named('two')).id, { command: 'two', tools: 'shell' });
    expect((await named('two')).tools).toBe('shell');
    expect(await there(CODEX)).toBe(false);
  });
  it('removes one from config.toml, with its group unless a record needs the place', async () => {
    await put(TOML, toml);
    await removeHook(ctx(), (await named('one')).id);
    expect(await get(TOML)).toBe(toml.slice(0, toml.indexOf('[[hooks')) + toml.slice(toml.indexOf('[[hooks.PreToolUse]]\n[[')));
    await removeHook(ctx(), (await named('two')).id);
    expect(await get(TOML)).toBe('# mine\nmodel = "x"\n\n# last\n[tui]\ntheme = "y"\n');
    const kept = `${toml}[hooks.state."${at(TOML)}:pre_tool_use:1:0"]\ntrusted_hash = "x"\n`;
    await put(TOML, kept);
    await removeHook(ctx(), (await named('one')).id);
    expect(await get(TOML)).toBe(kept.replace('[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "one"\ntimeout = 5\n', ''));
  });
  it('refuses one written on a single line there', async () => {
    const inline = 'hooks = { Stop = [{ hooks = [{ type = "command", command = "one" }] }] }\n';
    await put(TOML, inline);
    expect((await removeHook(ctx(), (await named('one')).id)).results[0]).toMatchObject({ ok: false, error: expect.stringContaining('Change it in the file') });
    expect(await get(TOML)).toBe(inline);
  });
  it('says that Codex reads both files', async () => {
    await put(TOML, toml);
    expect((await add({ moment: 'finish', command: 'x', agents: ['codex'] })).results[0]!.note).toContain('reads both files');
  });
});
