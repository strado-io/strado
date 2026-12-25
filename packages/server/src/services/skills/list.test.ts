import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listSkills } from './list.js';
import { activeVersion } from './plugins.js';
import { parseCodexConfig } from './settings.js';
import type { Skill } from './types.js';

let tmp: string, home: string, worktree: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'skills-list-')));
  home = path.join(tmp, 'home'); worktree = path.join(tmp, 'proj');
  await fs.mkdir(home); await fs.mkdir(worktree);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

const put = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(tmp, file)), { recursive: true });
  await fs.writeFile(path.join(tmp, file), text);
};
const skill = (dir: string, name = path.basename(dir), extra = '') => put(`${dir}/SKILL.md`, `---\nname: ${name}\ndescription: about ${name}\n${extra}---\nx\n`);
const link = async (at: string, to: string) => {
  await fs.mkdir(path.dirname(path.join(tmp, at)), { recursive: true });
  await fs.symlink(path.join(tmp, to), path.join(tmp, at));
};
const all = async (wt?: string) => (await listSkills({ home, worktree: wt })).entries.map((e) => e.skill);
const one = async (name: string, wt?: string) => (await all(wt)).find((s) => s.name === name)!;
const on = (s: Skill) => s.agents.filter((a) => a.on).map((a) => a.id);
const use = (s: Skill, id: string) => s.agents.find((a) => a.id === id)!;

describe('which agents find a skill', () => {
  it.each([
    ['home/.claude/skills', ['claude', 'opencode']], ['home/.agents/skills', ['codex', 'opencode', 'pi']], ['home/.codex/skills', ['codex']],
    ['home/.config/opencode/skill', ['opencode']], ['home/.config/opencode/skills', ['opencode']], ['home/.pi/agent/skills', ['pi']],
    ['proj/.claude/skills', ['claude', 'opencode']], ['proj/.agents/skills', ['codex', 'opencode', 'pi']], ['proj/.codex/skills', ['codex']],
    ['proj/.opencode/skill', ['opencode']], ['proj/.opencode/skills', ['opencode']], ['proj/.pi/skills', ['pi']],
  ])('in %s', async (root, want) => {
    await skill(`${root}/direct`); await skill(`${root}/group/deep`); await skill(`${root}/.backups/old`);
    await skill('ext/linked'); await link(`${root}/linked`, 'ext/linked');
    const list = await all(worktree);
    expect(list.map((s) => s.name).sort()).toEqual(['deep', 'direct', 'linked']);
    const get = (n: string) => list.find((s) => s.name === n)!;
    expect(on(get('direct'))).toEqual(want);
    expect(on(get('linked'))).toEqual(want);
    // Claude only looks one level down.
    expect(on(get('deep'))).toEqual(want.filter((a) => a !== 'claude'));
    const project = root.startsWith('proj');
    expect(get('direct')).toMatchObject({ source: project ? 'project' : 'personal', editable: true, ...(project ? { from: 'proj' } : {}) });
    expect(get('linked')).toMatchObject({ editable: false, locked: expect.stringContaining('outside') });
  });

  it('lists a shared skill once, and explains what can\'t be switched', async () => {
    await skill('home/.codex/skills/a'); await link('home/.claude/skills/a', 'home/.codex/skills/a');
    const list = await all();
    expect(list).toHaveLength(1);
    expect(list[0]!.agents).toEqual([
      { id: 'claude', on: true, invoke: '/a' },
      { id: 'codex', on: true, invoke: '$a', fixed: expect.stringContaining('Remove the skill') },
      { id: 'opencode', on: true, invoke: '@a', fixed: expect.stringContaining('Claude Code\'s skill folder') },
      { id: 'pi', on: false },
    ]);
    await skill('home/.agents/skills/b');
    expect(use(await one('b'), 'pi')).toEqual({ id: 'pi', on: true, invoke: '/skill:b', fixed: expect.stringContaining('~/.agents/skills') });
  });

  it('won\'t cut the only link to a skill kept elsewhere', async () => {
    await skill('ext/a'); await link('home/.pi/agent/skills/a', 'ext/a');
    expect(use(await one('a'), 'pi').fixed).toContain('only link');
  });

  it('uses the folder name for Claude and OpenCode, the frontmatter name for the others', async () => {
    await skill('home/.claude/skills/dir', 'front'); await link('home/.codex/skills/dir', 'home/.claude/skills/dir'); await link('home/.pi/agent/skills/dir', 'home/.claude/skills/dir');
    expect((await one('front')).agents.map((a) => a.invoke)).toEqual(['/dir', '$front', '@dir', '/skill:front']);
    await skill('home/.claude/skills/quiet', 'quiet', 'user-invocable: false\n');
    expect(use(await one('quiet'), 'claude')).toMatchObject({ on: true });
    expect(use(await one('quiet'), 'claude').invoke).toBeUndefined();
  });

  it('knows who wins when a name is taken twice', async () => {
    for (const r of ['home/.claude', 'proj/.claude', 'home/.agents', 'proj/.agents']) await skill(`${r}/skills/same`);
    const by = Object.fromEntries((await all(worktree)).map((s) => [path.relative(tmp, s.dir).replace('/skills/same', ''), s]));
    expect(on(by['home/.claude']!)).toEqual(['claude']);
    expect(on(by['proj/.claude']!)).toEqual([]);
    expect(use(by['proj/.claude']!, 'claude').fixed).toContain(path.join(home, '.claude/skills/same'));
    expect(on(by['home/.agents']!)).toEqual(['codex']);
    expect(on(by['proj/.agents']!)).toEqual(['codex', 'opencode', 'pi']);
  });

  it('survives links in circles', async () => {
    await skill('home/.agents/skills/a'); await link('home/.agents/skills/loop', 'home/.agents/skills'); await link('home/.agents/skills/gone', 'nowhere');
    expect((await all()).map((s) => s.name)).toEqual(['a']);
  });
});

describe('switched off in an agent\'s own settings', () => {
  it('is off and says so', async () => {
    for (const n of ['a', 'b', 'c']) await skill(`home/.agents/skills/${n}`);
    await skill('home/.claude/skills/d');
    await put('home/.codex/config.toml', `x = """\n[[skills.config]]\nname = "c"\nenabled = false\n"""\n[[skills.config]]\npath = "${home}/.agents/skills/a/SKILL.md"\nenabled = false\n\n[[skills.config]]\nname = "b"\nenabled = false\n`);
    await put('home/.config/opencode/opencode.jsonc', '{ // rules\n "permissions": [{"action":"skill","resource":"*","effect":"deny"},{"action":"skill","resource":"a*","effect":"allow"}] }');
    await put('home/.pi/agent/settings.json', '{"skills":["-skills/a"]}');
    await put('home/.claude/settings.json', '{"skillOverrides":{"d":"off"}}');
    expect(on(await one('a'))).toEqual(['opencode']);
    expect(on(await one('b'))).toEqual(['pi']);
    expect(on(await one('c'))).toEqual(['codex', 'pi']);
    expect(on(await one('d'))).toEqual([]);
    expect(use(await one('d'), 'claude').fixed).toBe('It is switched off in Claude Code\'s own settings.');
  });

  it('reads config.toml', () => {
    const c = parseCodexConfig('[plugins."a@m"] # c\nenabled = true\n[plugins.b]\nenabled=false\n[other]\nenabled = true\n[plugins.c]\n');
    expect([...c.plugins]).toEqual([['a@m', true], ['b', false], ['c', true]]);
  });
});

describe('plugins, built in and synced', () => {
  it('lists only the installed version of a Claude plugin, on when enabled', async () => {
    const base = 'home/.claude/plugins/cache/m/p';
    await skill(`${base}/2.0/skills/good`, 'other'); await skill(`${base}/1.0/skills/old`); await skill('ext/secret'); await skill(`${base}/2.0/extra/more`);
    await put(`${base}/2.0/.claude-plugin/plugin.json`, '{"name":"p","skills":["./extra","../../../../../../../ext"]}');
    await skill('home/.claude/plugins/cache/m/q/1/skills/elsewhere');
    await put('home/.claude/plugins/installed_plugins.json', JSON.stringify({ plugins: {
      'p@m': [{ scope: 'user', installPath: path.join(tmp, base, '2.0') }],
      'q@m': [{ scope: 'project', projectPath: '/other', installPath: path.join(home, '.claude/plugins/cache/m/q/1') }],
    } }));
    let list = await all();
    expect(list.map((s) => s.name)).toEqual(['more', 'other']);
    expect(on(list[1]!)).toEqual([]);
    await put('home/.claude/settings.json', '{"enabledPlugins":{"p@m":true}}');
    list = await all();
    expect(list[1]).toMatchObject({ source: 'plugin', from: 'p', editable: false });
    expect(use(list[1]!, 'claude')).toMatchObject({ on: true, invoke: '/p:good', fixed: expect.any(String) });
    expect(use(list[1]!, 'codex')).toMatchObject({ on: false, fixed: expect.stringContaining('plugin') });
  });

  it("lists the main checkout's plugins in its linked worktree", async () => {
    await put('proj/.git/worktrees/linked/HEAD', '');
    await put('linked/.git', `gitdir: ${worktree}/.git/worktrees/linked\n`);
    await skill('home/.claude/plugins/cache/m/p/1/skills/a');
    await put('home/.claude/plugins/installed_plugins.json', JSON.stringify({ plugins: {
      'p@m': [{ scope: 'local', projectPath: worktree, installPath: path.join(home, '.claude/plugins/cache/m/p/1') }],
    } }));
    await put('proj/.claude/settings.local.json', '{"enabledPlugins":{"p@m":true}}');
    expect(on(await one('a', path.join(tmp, 'linked')))).toEqual(['claude']);
    expect(await all()).toEqual([]);
  });

  it('treats a plugin kept in ~/.claude/skills as a plugin', async () => {
    await put('home/.claude/skills/kit/.claude-plugin/plugin.json', '{"name":"kit"}'); await skill('home/.claude/skills/kit/skills/a');
    expect(await all()).toMatchObject([{ name: 'a', source: 'plugin', from: 'kit' }]);
    // OpenCode doesn't know about plugins, but looks deep enough to find it.
    expect(on(await one('a'))).toEqual(['claude', 'opencode']);
    await put('home/.claude/settings.json', '{"enabledPlugins":{"kit@skills-dir":false}}');
    expect(on(await one('a'))).toEqual(['opencode']);
  });

  it('lists the version of a Codex plugin that Codex uses', async () => {
    for (const v of ['1.2.0', '1.10.0']) await skill(`home/.codex/plugins/cache/m/p/${v}/skills/a`, `v${v}`);
    await skill('home/.codex/plugins/cache/m/off/1/skills/b'); await skill('home/.codex/plugins/cache/m/unknown/1/skills/c');
    await skill('home/.codex/plugins/cache/m/far/1.0.0/skills/d'); await put('home/.codex/plugins/cache/m/far/.codex-remote-plugin-install.json', '{}');
    await put('home/.codex/config.toml', '[plugins."p@m"]\nenabled = true\n[plugins."off@m"]\nenabled = false\n');
    const list = await all();
    expect(list.map((s) => [s.name, on(s).length])).toEqual([['b', 0], ['d', 0], ['v1.10.0', 1]]);
    expect(use(list[2]!, 'codex').invoke).toBe('$p:v1.10.0');
    expect(use(list[1]!, 'codex').fixed).toContain('ChatGPT');
    expect(activeVersion(['1.0.0', 'local'])).toBe('local');
  });

  it('knows Codex\'s built-in skills', async () => {
    await skill('home/.codex/skills/.system/imagegen');
    expect(await all()).toMatchObject([{ source: 'builtin', editable: false }]);
    expect(on(await one('imagegen'))).toEqual(['codex']);
  });

  it('knows whose claude.ai skills are synced', async () => {
    await skill('home/.claude/skills/synced/org_me/pdf', 'mine'); await skill('home/.claude/skills/synced/org_you/doc', 'yours');
    await put('home/.claude.json', '{"oauthAccount":{"organizationUuid":"org","accountUuid":"me"}}');
    expect(await one('mine')).toMatchObject({ source: 'synced', editable: false });
    expect(use(await one('mine'), 'claude')).toMatchObject({ on: true, invoke: '/anthropic-skills:pdf' });
    expect(use(await one('yours'), 'claude').on).toBe(false);
    expect(use(await one('yours'), 'opencode').on).toBe(true);
  });
});

describe('damaged skills', () => {
  it('reports the problem and who still loads it', async () => {
    await put('home/.agents/skills/bare/SKILL.md', '# no frontmatter\n'); await put('home/.agents/skills/colon/SKILL.md', '---\nname: colon\ndescription: when: x\n---\n');
    await put('home/.agents/skills/none/notes.txt', 'x'); await fs.mkdir(path.join(home, '.agents/skills/empty')); await skill('home/.agents/skills/ok');
    const list = await all();
    expect(list.map((s) => [s.name, on(s), !!s.problem])).toEqual([
      ['bare', ['opencode'], true], ['colon', ['codex', 'opencode'], true], ['none', [], true], ['ok', ['codex', 'opencode', 'pi'], false],
    ]);
  });

  it('never opens a SKILL.md that leads out of its folder', async () => {
    await put('secret', '---\ndescription: hush\n---\n'); await link('proj/.claude/skills/a/SKILL.md', 'secret');
    expect(await one('a', worktree)).toMatchObject({ description: '', editable: false, problem: expect.stringContaining('leads out') });
  });

  it('reads frontmatter longer than the first read', async () => {
    await put('home/.agents/skills/long/SKILL.md', `---\ndescription: ${'x'.repeat(9000)}\nname: late\n---\n`);
    expect((await one('late')).description).toHaveLength(9000);
  });
});

it('puts them in order', async () => {
  await skill('home/.codex/skills/.system/a'); await skill('proj/.pi/skills/a2'); await skill('home/.agents/skills/z'); await skill('home/.agents/skills/b');
  await put('home/.claude/skills/kit/.claude-plugin/plugin.json', '{}'); await skill('home/.claude/skills/kit/skills/a3'); await skill('home/.claude/skills/synced/o_a/a4');
  expect((await all(worktree)).map((s) => s.name)).toEqual(['b', 'z', 'a2', 'a4', 'a3', 'a']);
});
