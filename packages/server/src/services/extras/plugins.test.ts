// The fake programs answer the way the installed ones were seen to.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listExtras } from './index.js';
import { pluginCatalog } from './pluginCatalog.js';
import { addPlugin, checkRef, removePlugin, switchPlugin } from './pluginChange.js';
import { LIMITS } from './program.js';

let tmp: string, home: string;
const before = { SHELL: process.env.SHELL, PATH: process.env.PATH, ...LIMITS };
const put = async (file: string, content: unknown, mode?: number) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
  if (mode) await fs.chmod(file, mode);
};
const at = (...p: string[]) => path.join(home, ...p);
const text = (...p: string[]) => fs.readFile(at(...p), 'utf8');
/** Writes down its arguments, then runs `script`. */
const fake = (name: string, script: string) => put(path.join(tmp, 'bin', name), `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a" >> "${tmp}/calls"; done; echo >> "${tmp}/calls"\n${script}\n`, 0o755);
const calls = async () => (await fs.readFile(path.join(tmp, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
const find = async (id: string) => (await listExtras({ home })).plugins.find((p) => p.id === id);

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'plugins-')));
  home = path.join(tmp, 'home');
  await fs.mkdir(home);
  // A login shell that leaves PATH alone, so only the fakes are found.
  await put(path.join(tmp, 'sh'), '#!/bin/sh\nexec /bin/sh -c "$3"\n', 0o755);
  process.env.SHELL = path.join(tmp, 'sh');
  process.env.PATH = `${path.join(tmp, 'bin')}:/usr/bin:/bin`;
});
afterEach(async () => {
  process.env.SHELL = before.SHELL; process.env.PATH = before.PATH;
  LIMITS.change = before.change; LIMITS.list = before.list;
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('what may be handed to a program', () => {
  it('takes what each agent takes', () => {
    for (const ref of ['a@b', 'sage-math-tools-by-justice-e.-chase@anthropic-plugin-directory']) expect(checkRef('claude', ref)).toBe(ref);
    for (const ref of ['left-pad', '@acme/tools@^1.2.0', 'github:acme/tools#v1', 'https://github.com/acme/tools', 'git+https://github.com/acme/tools.git#main', 'git@github.com:acme/tools.git']) expect(checkRef('opencode', ref)).toBe(ref);
    for (const ref of ['npm:@acme/tools@1.0.0', 'git:github.com/acme/tools@v1', 'git:git@github.com:acme/tools', 'https://github.com/acme/tools', 'ssh://git@github.com/acme/tools']) expect(checkRef('pi', ref)).toBe(ref);
    expect(checkRef('pi', ' left-pad ')).toBe('npm:left-pad');
  });
  it('refuses options, commands, paths and passwords', async () => {
    const bad = ['', '-x', '--help', '--yes@m', '-g@m', 'a b', 'a\nb', 'a\0b', '$(id)', '`id`', 'a;id', 'a|id', '../x', './x', '/etc', '~/x', 'file:../x', 'file:///etc', 'x@file:../y', 'x@npm:y', 'x@https://e.example/y.tgz',
      'git+file:///x', 'ext::sh -c id', 'npm:-x', 'npm:--registry=http://e', 'git:-oProxyCommand=id/x', 'git:github.com/a/--upload-pack=id', 'git:github.com/a/b@--x', 'github:a/b#--x', 'github:a/..', 'https://github.com/../x', 'http://github.com/a/b', 'https://user:pw@github.com/a/b', 'ssh://-oProxyCommand=id/a/b'];
    for (const agent of ['claude', 'codex', 'opencode', 'pi'] as const) for (const ref of bad) expect(() => checkRef(agent, ref), `${agent} ${ref}`).toThrow();
    for (const agent of ['claude', 'codex'] as const) for (const ref of ['a', '@b', 'a@', 'a@b@c', 'a@b/c']) expect(() => checkRef(agent, ref)).toThrow();
  });
});

describe('the program', () => {
  const json = (o: object) => `echo '${JSON.stringify(o)}'`;
  it('is run without a terminal, a shell or a question, in the home it is about', async () => {
    process.env.CLAUDE_CONFIG_DIR = '/elsewhere';
    await fake('claude', `[ -t 0 ] && exit 3; read x && exit 4; (: < /dev/tty) 2>/dev/null && exit 5\n[ "$HOME" = "${home}" ] && [ -z "$CLAUDE_CONFIG_DIR" ] && [ "$GIT_TERMINAL_PROMPT" = 0 ] || exit 6\n${json({ outcome: 'ok', message: 'Successfully installed' })}`);
    expect(await addPlugin({ home }, { agent: 'claude', ref: 'a@m' })).toEqual({ results: [{ agent: 'claude', ok: true }] });
    delete process.env.CLAUDE_CONFIG_DIR;
    expect(await calls()).toEqual(['[plugin][install][--json][--scope][user][--][a@m]']);
  });
  it('is stopped when it hangs, with what it started', async () => {
    LIMITS.change = 1000;
    await fake('pi', `sleep 30 & echo $! > "${tmp}/pid"; wait`);
    const { results } = await addPlugin({ home }, { agent: 'pi', ref: 'npm:x' });
    expect(results).toEqual([{ agent: 'pi', ok: false, error: 'Pi took more than 1 seconds, so Strado stopped it. Check the list before you try again.' }]);
    const pid = Number(await fs.readFile(path.join(tmp, 'pid'), 'utf8'));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });
  it('says so when the agent is not installed', async () => {
    expect((await addPlugin({ home }, { agent: 'codex', ref: 'a@m' })).results[0]!.error).toBe("Codex isn't installed on this machine.");
  });
  it('has its failures put in plain words', async () => {
    const said = async (script: string) => { await fake('opencode', `${script}; exit 1`); return (await addPlugin({ home }, { agent: 'opencode', ref: 'x' })).results[0]!.error; };
    expect(await said("printf 'NpmInstallFailedError: Failed to install x: 404 Not Found - GET https://r/x\\n    at catch (/$bunfs/root/chunk.js:3:1)\\n' >&2")).toBe("There's no package with that name.");
    expect(await said("echo \"fatal: could not read Username for 'https://github.com': terminal prompts disabled\" >&2")).toMatch(/^That address couldn't be opened/);
    expect(await said(`printf 'Error: \\033[31mbad ${home}/x https://me:hunter2@e.example/ --token hunter2\\n    at foo (/a.js:1:1)\\n' >&2`)).toBe('bad ~/x https://e.example/ --token ***');
    expect(await said(':')).toBe("OpenCode couldn't do it (it ended with code 1).");
  });
  it('makes one change at a time for an agent', async () => {
    await fake('pi', `[ -e "${tmp}/busy" ] && exit 9; touch "${tmp}/busy"; sleep 0.2; rm "${tmp}/busy"`);
    const all = await Promise.all(['a', 'b', 'c'].map((ref) => addPlugin({ home }, { agent: 'pi', ref })));
    expect(all.every((r) => r.results[0]!.ok)).toBe(true);
  });
});

describe('Claude Code', () => {
  const ID = 'claude:tools@m';
  const answer = (o: object, code = 0) => fake('claude', `echo 'Something first'\ncat <<'X'\n${JSON.stringify(o)}\nX\nexit ${code}`);
  beforeEach(async () => {
    await put(at('.claude/plugins/installed_plugins.json'), { plugins: {
      'tools@m': [{ scope: 'user', installPath: at('c/tools') }], 'theirs@m': [{ scope: 'project', projectPath: path.join(tmp, 'p'), installPath: at('c/theirs') }], 'managed@m': [{ scope: 'managed', installPath: at('c/managed') }],
    } });
    for (const n of ['tools', 'theirs', 'managed']) await put(at('c', n, '.claude-plugin/plugin.json'), { name: n });
    await put(at('.claude/skills/mine/.claude-plugin/plugin.json'), { name: 'mine' });
    await put(at('.claude/plugins/synced/acc/manifest.json'), { plugins: [{ name: 'cloud' }] });
    await fs.mkdir(at('.claude/plugins/synced/acc/cloud'));
  });
  it('says which plugins can be changed here', async () => {
    const may = async (worktree?: string) => Object.fromEntries((await listExtras({ home, worktree })).plugins.map((p) => [p.id.slice(7), `${p.canToggle ? 'T' : ''}${p.canRemove ? 'R' : ''}`]));
    const p = path.join(tmp, 'p');
    await put(path.join(p, '.claude/settings.json'), { enabledPlugins: { 'tools@m': false } });
    expect(await may()).toEqual({ 'tools@m': 'TR', 'managed@m': '', 'mine@skills-dir': 'T', 'cloud@synced': 'T' });
    expect(await may(p)).toEqual({ 'tools@m': 'R', 'theirs@m': '', 'managed@m': '', 'mine@skills-dir': 'T', 'cloud@synced': 'T' });
  });
  it('switches and removes with its own command', async () => {
    await answer({ outcome: 'ok', message: 'done — warning: required by a' });
    expect((await switchPlugin({ home }, ID, false)).results[0]!.ok).toBe(true);
    expect((await switchPlugin({ home }, 'claude:mine@skills-dir', true)).results[0]!.ok).toBe(true);
    expect((await removePlugin({ home }, ID)).results[0]!.note).toBe('Still installed and needing it: a.');
    expect(await calls()).toEqual(['disable][--json][--scope][user][--][tools@m', 'enable][--json][--scope][user][--][mine@skills-dir', 'uninstall][--json][--scope][user][--][tools@m'].map((c) => `[plugin][${c}]`));
    await expect(removePlugin({ home }, 'claude:cloud@synced')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(removePlugin({ home }, 'claude:gone@m')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await calls()).toHaveLength(3);
  });
  it('passes on what is left for the person to do', async () => {
    const add = async () => (await addPlugin({ home }, { agent: 'claude', ref: 'a@m' })).results[0]!;
    await answer({ outcome: 'ok', message: 'Installed (+ 1 dependency: b)\n1 option', unsetOptionCount: 1 });
    expect((await add()).note).toBe('It also installed what it needs: b. It has a setting for you to fill in: type /plugin configure a@m in Claude Code.');
    await answer({ outcome: 'failed', failureCode: 'command_source_refused', message: 'long', shownCommand: { command: 'xcrun agent' } }, 1);
    expect(await add()).toEqual({ agent: 'claude', ok: false, error: 'Installing this one runs a command on your machine (xcrun agent), and Claude Code wants you to approve it yourself. In a terminal, run: claude plugin install a@m' });
    await answer({ outcome: 'failed', message: 'Plugin "a" not found in marketplace "m"' }, 1);
    expect((await add()).error).toBe('Plugin "a" not found in marketplace "m"');
    await answer({ outcome: 'failed', message: 'x', disableFirst: ['b@m'] }, 1);
    expect((await switchPlugin({ home }, ID, false)).results[0]!.error).toBe('b@m still needs this one. Turn that off first.');
    await answer({ outcome: 'failed', message: 'x', alreadyInGoalState: true }, 1);
    expect((await switchPlugin({ home }, ID, true)).results[0]).toEqual({ agent: 'claude', ok: true });
  });
});

describe('Codex', () => {
  beforeEach(async () => {
    await put(at('.codex/config.toml'), '# mine\nmodel = "x"\n\n[plugins."tools@mk"]\nenabled = true # why\n');
    await put(at('.codex/plugins/cache/mk/tools/1.0.0/.codex-plugin/plugin.json'), { name: 'tools' });
  });
  it('adds and removes with its own command, leaving the slow account list out', async () => {
    await fake('codex', `echo '{"authPolicy":"ON_INSTALL"}'`);
    expect((await addPlugin({ home }, { agent: 'codex', ref: 'a@mk' })).results[0]!.note).toMatch(/sign in/);
    expect((await removePlugin({ home }, 'codex:tools@mk')).results).toEqual([{ agent: 'codex', ok: true }]);
    expect(await calls()).toEqual(['[plugin][add][--json][--disable][remote_plugin][--][a@mk]', '[plugin][remove][--json][--disable][remote_plugin][--][tools@mk]']);
  });
  it('manages with a Codex that has no such switch', async () => {
    await fake('codex', '[ "$4" = --disable ] && { echo "Error: Unknown feature flag: remote_plugin" >&2; exit 1; }; echo "{}"');
    expect((await addPlugin({ home }, { agent: 'codex', ref: 'a@mk' })).results).toEqual([{ agent: 'codex', ok: true }]);
  });
  it('is switched in config.toml, and nothing else there changes', async () => {
    await switchPlugin({ home }, 'codex:tools@mk', false);
    expect(await text('.codex/config.toml')).toBe('# mine\nmodel = "x"\n\n[plugins."tools@mk"]\nenabled = false # why\n');
    expect((await find('codex:tools@mk'))!.enabled).toBe(false);
  });
});

describe('OpenCode', () => {
  it('adds with its own command, and has no on and off', async () => {
    await fake('opencode', `mkdir -p "$XDG_CONFIG_HOME/opencode"; echo '{"plugins":["left-pad@1.0.0","git+ssh://git@github.com/acme/tools.git#v1"]}' > "$XDG_CONFIG_HOME/opencode/opencode.json"`);
    expect((await addPlugin({ home }, { agent: 'opencode', ref: 'left-pad@1.0.0' })).results[0]!.ok).toBe(true);
    expect(await calls()).toEqual(['[plugin][add][--][left-pad@1.0.0]']);
    expect(await find('opencode:left-pad')).toMatchObject({ version: '1.0.0', from: 'npm', canRemove: true });
    const git = (await listExtras({ home })).plugins.find((p) => p.from === 'git')!;
    expect(git).toMatchObject({ name: 'acme/tools', canRemove: true });
    await fake('opencode', '');
    await removePlugin({ home }, git.id);
    expect((await calls()).at(-1)).toBe('[plugin][remove][--][git+ssh://git@github.com/acme/tools.git#v1]');
    expect(await find(git.id)).toBeUndefined();
    await expect(switchPlugin({ home }, 'opencode:left-pad', false)).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('takes out the entries its own command leaves', async () => {
    await fake('opencode', 'echo "Plugin is not configured"; exit 1');
    await put(at('.config/opencode/opencode.jsonc'), '{\n  // mine\n  "plugin": ["left-pad@1.0.0", "other"],\n  "plugins": [\n    ["left-pad", { "a": 1 }],\n    "left-pad@2",\n    "-left-pad"\n  ]\n}\n');
    await put(at('.config/opencode/plugins/own.ts'), '');
    expect((await removePlugin({ home }, 'opencode:left-pad')).results).toEqual([{ agent: 'opencode', ok: true }]);
    expect(await text('.config/opencode/opencode.jsonc')).toBe('{\n  // mine\n  "plugin": [ "other"],\n  "plugins": [\n    "-left-pad"\n  ]\n}\n');
    expect(await calls()).toEqual(['[plugin][remove][--][left-pad@2]']);
    // A file of the person's own is not ours to delete.
    expect((await find(`opencode:${at('.config/opencode/plugins/own.ts')}`))!.canRemove).toBeUndefined();
  });
});

describe('Pi', () => {
  const settings = '.pi/agent/settings.json';
  const read = async () => JSON.parse(await text(settings));
  it('turns a package off by loading nothing from it, and on again', async () => {
    await put(at(settings), '{\n  "theme": "x",\n  "packages": [\n    "npm:left-pad@1.0.0"\n  ]\n}\n');
    await put(at('.pi/agent/npm/node_modules/left-pad/package.json'), { name: 'left-pad' });
    await switchPlugin({ home }, 'pi:npm:left-pad', false);
    expect((await read()).packages).toEqual([{ source: 'npm:left-pad@1.0.0', extensions: [], skills: [], prompts: [], themes: [] }]);
    expect(await find('pi:npm:left-pad')).toMatchObject({ enabled: false, canToggle: true, canRemove: true });
    await switchPlugin({ home }, 'pi:npm:left-pad', true);
    expect(await text(settings)).toBe('{\n  "theme": "x",\n  "packages": [\n    "npm:left-pad@1.0.0"\n  ]\n}\n');
  });
  it('leaves a package alone when the person picked parts of it', async () => {
    await put(at(settings), { packages: [{ source: 'npm:left-pad', skills: [] }] });
    await put(at('.pi/agent/npm/node_modules/left-pad/package.json'), { name: 'left-pad' });
    const p = await find('pi:npm:left-pad');
    expect(p).toMatchObject({ enabled: true, canRemove: true });
    expect(p!.canToggle).toBeUndefined();
  });
  it('switches a single file, over a pattern too', async () => {
    const id = `pi:${at('.pi/agent/extensions/x.ts')}`;
    await put(at('.pi/agent/extensions/x.ts'), '');
    await switchPlugin({ home }, id, false);
    expect(await read()).toEqual({ extensions: ['-extensions/x.ts'] });
    expect((await find(id))!.enabled).toBe(false);
    await put(at(settings), { extensions: ['!**/x.ts', '-extensions/x.ts'] });
    await switchPlugin({ home }, id, true);
    expect(await read()).toEqual({ extensions: ['!**/x.ts', '+extensions/x.ts'] });
    expect((await find(id))!.enabled).toBe(true);
    await expect(removePlugin({ home }, id)).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('switches a file on again when its rule is written with ~', async () => {
    const id = `pi:${at('.pi/agent/extensions/x.ts')}`;
    await put(at('.pi/agent/extensions/x.ts'), '');
    await put(at(settings), { extensions: ['-~/.pi/agent/extensions/x.ts'] });
    expect((await find(id))!.enabled).toBe(false);
    await switchPlugin({ home }, id, true);
    expect((await find(id))!.enabled).toBe(true);
  });
  it('switches one when the settings file is empty', async () => {
    const id = `pi:${at('.pi/agent/extensions/x.ts')}`;
    await put(at('.pi/agent/extensions/x.ts'), '');
    await put(at(settings), '');
    expect((await switchPlugin({ home }, id, false)).results[0]!.ok).toBe(true);
    expect(await read()).toEqual({ extensions: ['-extensions/x.ts'] });
  });
  it('removes with its own command, naming a folder in full', async () => {
    await fake('pi', ':');
    await put(at(settings), { packages: ['../../lp', 'git:github.com/acme/tools@v1'] });
    await fs.mkdir(at('lp')); await fs.mkdir(at('.pi/agent/git/github.com/acme/tools'), { recursive: true });
    await removePlugin({ home }, `pi:${at('lp')}`);
    await removePlugin({ home }, 'pi:github.com:acme/tools');
    expect(await calls()).toEqual([`[remove][${at('lp')}]`, '[remove][git:github.com/acme/tools@v1]']);
  });
  it('does not touch a settings file it cannot read', async () => {
    await put(at('.pi/agent/extensions/x.ts'), '');
    await put(at(settings), '{ "packages": [');
    expect((await switchPlugin({ home }, `pi:${at('.pi/agent/extensions/x.ts')}`, false)).results[0]!.error).toMatch(/isn't valid JSON/);
    expect(await text(settings)).toBe('{ "packages": [');
  });
});

describe('the catalogue', () => {
  const claude = (available: object[]) => put(path.join(tmp, 'list.json'), { installed: [], available }).then(() => fake('claude', `cat "${tmp}/list.json"`));
  const one = (name: string, marketplaceName: string, description = '', installCount?: number) => ({ pluginId: `${name}@${marketplaceName}`, name, marketplaceName, description, source: './', ...(installCount ? { installCount } : {}) });
  it('puts names first when searched, and the official ones first when not', async () => {
    await claude([one('aaa', 'big', 'with git inside'), one('git-tools', 'big'), one('my-git', 'big'), one('git', 'big'), one('few', 'claude-plugins-official', 'git', 5), one('many', 'claude-plugins-official', '', 50)]);
    const refs = async (s: string) => (await pluginCatalog({ home }, 'claude', s)).plugins.map((p) => p.name);
    expect(await refs('git')).toEqual(['git', 'git-tools', 'my-git', 'few', 'aaa']);
    expect((await refs('')).slice(0, 3)).toEqual(['many', 'few', 'aaa']);
    expect(await refs('GIT inside')).toEqual(['aaa']);
    expect(await refs('(')).toEqual([]);
    // Asked for once, kept for the rest.
    expect(await calls()).toHaveLength(1);
    expect((await pluginCatalog({ home }, 'claude', 'many')).plugins).toEqual([{ ref: 'many@claude-plugins-official', name: 'many', description: '', from: 'claude-plugins-official' }]);
  });
  it('sends the first of many, says how many, and marks what is installed', async () => {
    await claude(Array.from({ length: 7000 }, (_, i) => one(`p${i}`, 'big')));
    await put(at('.claude/plugins/installed_plugins.json'), { plugins: { 'mine@m': [{ installPath: at('c/mine') }] } });
    await put(at('c/mine/.claude-plugin/plugin.json'), { name: 'mine', description: 'D' });
    const all = await pluginCatalog({ home }, 'claude', '');
    expect([all.plugins.length, all.total]).toEqual([40, 7001]);
    expect((await pluginCatalog({ home }, 'claude', 'mine')).plugins).toEqual([{ ref: 'mine@m', name: 'mine', description: 'D', from: 'm', installed: true }]);
  });
  it("reads Codex's descriptions from the plugins' folders", async () => {
    await put(path.join(tmp, 'mk/linear/.codex-plugin/plugin.json'), { interface: { displayName: 'Linear', shortDescription: 'Issues' } });
    await fake('codex', `[ "$5 $6" = "--disable remote_plugin" ] || exit 1\necho '${JSON.stringify({ available: [{ pluginId: 'linear@mk', name: 'linear', marketplaceName: 'mk', source: { source: 'local', path: path.join(tmp, 'mk/linear') } }, { pluginId: 'no@mk', name: 'no', marketplaceName: 'mk', installPolicy: 'NOT_AVAILABLE' }] })}'`);
    expect(await pluginCatalog({ home }, 'codex', '')).toEqual({ plugins: [{ ref: 'linear@mk', name: 'Linear', description: 'Issues', from: 'mk' }], total: 1 });
  });
  it('ends when the program hangs or answers nonsense, and asks again next time', async () => {
    LIMITS.list = 500;
    await fake('codex', 'sleep 30');
    await expect(pluginCatalog({ home }, 'codex', '')).rejects.toThrow('Codex took more than 1 seconds');
    await fake('codex', 'echo hello');
    await expect(pluginCatalog({ home }, 'codex', '')).rejects.toThrow("can't read");
  });
  it('says what to type for the agents without one', async () => {
    for (const agent of ['opencode', 'pi'] as const) expect(await pluginCatalog({ home }, agent, 'x')).toEqual({ plugins: [], total: 0, free: expect.stringContaining('owner/repo') });
  });
});
