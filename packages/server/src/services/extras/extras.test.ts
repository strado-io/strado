// The layouts here copy what the installed agents were seen to read; the notes
// at the top of claude.ts, codex.ts, opencode.ts and pi.ts say how.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeAgentHookCommand, claudeHookCommand, codexNotifyScriptPath } from '../claudeHooks.js';
import { codexHash } from './codexTrust.js';
import { listExtras } from './index.js';
import { MOMENTS } from './moments.js';

let tmp: string;
let home: string;
let project: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'extras-')));
  home = path.join(tmp, 'home');
  project = path.join(tmp, 'project');
  await fs.mkdir(home); await fs.mkdir(project);
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

const put = async (file: string, content: unknown) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
};
const run = (command: string, matcher?: string) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: 'command', command }] });
const skill = (dir: string) => put(path.join(dir, 'SKILL.md'), '---\nname: x\n---\n');
const list = (worktree?: string) => listExtras({ home, worktree });
const linkedWorktree = async () => {
  const wt = path.join(tmp, 'linked');
  await fs.mkdir(path.join(project, '.git', 'worktrees', 'linked'), { recursive: true });
  await put(path.join(wt, '.git'), `gitdir: ${project}/.git/worktrees/linked\n`);
  return wt;
};

it('is empty, with nothing to report, on a machine with no agents', async () => {
  expect(await list(project)).toEqual({ hooks: [], plugins: [], problems: [], moments: MOMENTS });
});

it('says which file is broken without quoting it, and still lists the rest', async () => {
  await put(path.join(home, '.claude', 'settings.json'), '{ "secret": hunter2');
  await put(path.join(home, '.codex', 'config.toml'), 'token = hunter2');
  await put(path.join(home, '.codex', 'hooks.json'), { hooks: { Stop: [run('echo hi')] } });
  await put(path.join(home, '.config', 'opencode', 'opencode.json'), '[1]');
  const { hooks, problems } = await list();
  expect(hooks.map((h) => h.command)).toEqual(['echo hi']);
  expect(problems).toEqual(expect.arrayContaining([
    "~/.claude/settings.json isn't valid JSON, so what's in it isn't shown.",
    "~/.codex/config.toml isn't valid TOML, so what's in it isn't shown.",
    "~/.config/opencode/opencode.json isn't valid JSON, so what's in it isn't shown.",
  ]));
  expect(JSON.stringify(problems)).not.toContain('hunter2');
});

it('survives values of the wrong shape', async () => {
  await put(path.join(home, '.claude', 'settings.json'), { hooks: { Stop: 'x', PreToolUse: [null, 3, { hooks: [null, {}, { type: 'command' }, { type: 'new', x: 1 }] }] }, enabledPlugins: [] });
  await put(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { bad: 1, 'a@b': [{ installPath: 5 }], 'c@d': null } });
  await put(path.join(home, '.codex', 'hooks.json'), { hooks: [] });
  await put(path.join(home, '.pi', 'agent', 'settings.json'), { packages: [1, {}, null], extensions: 7 });
  await put(path.join(home, '.config', 'opencode', 'opencode.json'), { plugin: { a: 1 }, plugins: [null, 2, []] });
  expect(await list()).toMatchObject({ hooks: [], plugins: [], problems: [] });
});

describe('Claude Code', () => {
  it('reads personal, project and local hooks, with who put them there', async () => {
    await put(path.join(home, '.claude', 'settings.json'), { hooks: { PreToolUse: [run('check --token hunter2', 'Bash'), run('all', '*')], BrandNewThing: [run('later')] } });
    await put(path.join(project, '.claude', 'settings.json'), { hooks: { Stop: [run('make lint')] } });
    await put(path.join(project, '.claude', 'settings.local.json'), { hooks: { Stop: [run(claudeHookCommand('idle')), run(claudeAgentHookCommand('stop')), run('say done')], PermissionRequest: [run(claudeAgentHookCommand('permission'))] } });
    const { hooks } = await list(project);
    expect(hooks.map((h) => [h.event, h.when, h.matcher, h.owner, path.relative(tmp, h.file)])).toEqual([
      ['PreToolUse', 'Before a tool runs', 'Bash', 'you', 'home/.claude/settings.json'],
      ['PreToolUse', 'Before a tool runs', undefined, 'you', 'home/.claude/settings.json'],
      ['PermissionRequest', 'When the agent asks for permission', undefined, 'strado', 'project/.claude/settings.local.json'],
      ['Stop', 'When the agent finishes', undefined, 'project', 'project/.claude/settings.json'],
      ['Stop', 'When the agent finishes', undefined, 'strado', 'project/.claude/settings.local.json'],
      ['Stop', 'When the agent finishes', undefined, 'strado', 'project/.claude/settings.local.json'],
      ['Stop', 'When the agent finishes', undefined, 'you', 'project/.claude/settings.local.json'],
      ['BrandNewThing', 'On "brand new thing"', undefined, 'you', 'home/.claude/settings.json'],
    ]);
    expect(hooks[0]!.command).toBe('check --token ***');
    expect(new Set(hooks.map((h) => h.id)).size).toBe(hooks.length);
    expect((await list(project)).hooks).toEqual(hooks);
    expect((await list()).hooks).toHaveLength(3);
  });

  it('knows an old Strado entry with its path written out', async () => {
    await put(path.join(home, '.claude', 'settings.json'), { hooks: { Stop: [run('node "/old/hooks/claude-status-hook.mjs" idle 7777')] } });
    expect((await list()).hooks[0]!.owner).toBe('strado');
  });

  it('describes hooks that are not commands', async () => {
    const hooks = [{ type: 'http', url: 'https://x.io/h?token=hunter2' }, { type: 'mcp_tool', server: 's', tool: 't' }, { type: 'prompt', prompt: 'Is it safe?' }, { type: 'command', command: 'a', args: ['b c', '--token', 'hunter2'], if: 'Bash(git *)' }];
    await put(path.join(home, '.claude', 'settings.json'), { hooks: { PreToolUse: [{ matcher: 'Bash', hooks }] } });
    const got = (await list()).hooks;
    expect(got.map((h) => h.command)).toEqual(['POST https://x.io/h?token=***', 'MCP tool t from s', 'Ask the model: Is it safe?', "a 'b c' --token ***"]);
    expect(got[3]!.matcher).toBe('Bash, if Bash(git *)');
  });

  it("adds the main checkout's local settings for a linked worktree", async () => {
    const wt = await linkedWorktree();
    await put(path.join(project, '.claude', 'settings.local.json'), { hooks: { Stop: [run('from main')] } });
    await put(path.join(project, '.claude', 'settings.json'), { hooks: { Stop: [run("main's project file")] } });
    expect((await list(wt)).hooks.map((h) => h.command)).toEqual(['from main']);
  });

  it('shows no hooks when they are all turned off, and says so', async () => {
    await put(path.join(home, '.claude', 'settings.json'), { disableAllHooks: true, hooks: { Stop: [run('x')] } });
    const off = await list(project);
    expect(off.hooks).toEqual([]);
    expect(off.problems[0]).toContain('~/.claude/settings.json');
    await put(path.join(project, '.claude', 'settings.json'), { disableAllHooks: false });
    expect((await list(project)).hooks).toHaveLength(1);
  });

  const install = async (id: string, manifest: object | null, over: object = {}) => {
    const root = path.join(home, '.claude', 'plugins', 'cache', id.replace('@', '-'), '1.0.0');
    await fs.mkdir(root, { recursive: true });
    if (manifest) await put(path.join(root, '.claude-plugin', 'plugin.json'), manifest);
    const file = path.join(home, '.claude', 'plugins', 'installed_plugins.json');
    const now = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{"version":2,"plugins":{}}'));
    now.plugins[id] = [...(now.plugins[id] ?? []), { scope: 'user', installPath: root, version: '1.0.0', ...over }];
    await put(file, now);
    return root;
  };

  it('lists a plugin with what its installed folder brings', async () => {
    const root = await install('tools@market', {
      name: 'tools', description: 'Handy tools', skills: ['./more', '../../outside'], commands: undefined,
      hooks: ['./extra.json', '../../escape.json', { Stop: [run('inline')] }], mcpServers: { a: { command: 'x' } },
    });
    await put(path.join(home, '.claude', 'settings.json'), { enabledPlugins: { 'tools@market': true } });
    await skill(path.join(root, 'skills', 'one')); await skill(path.join(root, 'more', 'two')); await skill(path.join(root, '..', '..', 'outside', 'no'));
    await fs.mkdir(path.join(root, 'skills', 'not-a-skill'));
    await put(path.join(root, 'commands', 'go.md'), 'x'); await put(path.join(root, 'commands', 'sub', 'deep.md'), 'x');
    await put(path.join(root, 'hooks', 'hooks.json'), { hooks: { PreToolUse: [run('"${CLAUDE_PLUGIN_ROOT}"/check.sh')] } });
    await put(path.join(root, 'extra.json'), { hooks: { SessionStart: [run('extra')] } });
    await put(path.join(root, '..', '..', 'escape.json'), { hooks: { SessionStart: [run('escaped')] } });
    await put(path.join(root, '.mcp.json'), { mcpServers: { a: { command: 'y' }, b: { command: 'z' } } });
    const { hooks, plugins, problems } = await list();
    expect(problems).toEqual([]);
    expect(plugins).toEqual([{ id: 'claude:tools@market', agent: 'claude', name: 'tools', description: 'Handy tools', version: '1.0.0', from: 'market', enabled: true, brings: { skills: 2, hooks: 3, commands: 2, mcp: 2 }, canToggle: true, canRemove: true }]);
    expect(hooks.map((h) => [h.command, h.owner, h.from])).toEqual([['extra', 'plugin', 'tools'], ['"${CLAUDE_PLUGIN_ROOT}"/check.sh', 'plugin', 'tools'], ['inline', 'plugin', 'tools']]);
  });

  it('leaves out the hooks of a plugin that is off, the closest settings deciding', async () => {
    const root = await install('tools@market', { name: 'tools' });
    await put(path.join(root, 'hooks', 'hooks.json'), { hooks: { Stop: [run('x')] } });
    await put(path.join(home, '.claude', 'settings.json'), { enabledPlugins: { 'tools@market': false } });
    const off = await list(project);
    expect(off.hooks).toEqual([]);
    expect(off.plugins[0]).toMatchObject({ enabled: false, brings: { hooks: 1 } });
    await put(path.join(project, '.claude', 'settings.json'), { enabledPlugins: { 'tools@market': true } });
    expect((await list(project)).hooks).toHaveLength(1);
  });

  it('has an installed plugin off until the settings name it', async () => {
    const root = await install('tools@market', { name: 'tools', defaultEnabled: true });
    await put(path.join(root, 'hooks', 'hooks.json'), { hooks: { Stop: [run('x')] } });
    expect(await list()).toMatchObject({ hooks: [], plugins: [{ enabled: false }] });
    await put(path.join(home, '.claude', 'settings.json'), { enabledPlugins: { 'tools@market': true } });
    expect((await list()).plugins[0]!.enabled).toBe(true);
  });

  it('follows the defaultEnabled of one in the skills folder until the person chooses', async () => {
    await put(path.join(home, '.claude', 'skills', 'quiet', '.claude-plugin', 'plugin.json'), { name: 'quiet', defaultEnabled: false });
    expect((await list()).plugins[0]!.enabled).toBe(false);
    await put(path.join(home, '.claude', 'settings.json'), { enabledPlugins: { 'quiet@skills-dir': true } });
    expect((await list()).plugins[0]!.enabled).toBe(true);
  });

  it('shows a plugin installed for one project only there', async () => {
    await install('tools@market', { name: 'tools' }, { scope: 'project', projectPath: project });
    expect((await list()).plugins).toEqual([]);
    expect((await list(project)).plugins).toHaveLength(1);
    expect((await list(await linkedWorktree())).plugins).toHaveLength(1);
  });

  it('describes a plugin with no manifest from its marketplace', async () => {
    await install('lsp@market', null);
    const market = path.join(tmp, 'market');
    await put(path.join(home, '.claude', 'plugins', 'known_marketplaces.json'), { market: { installLocation: market } });
    await put(path.join(market, '.claude-plugin', 'marketplace.json'), { plugins: [{ name: 'lsp', description: 'Code intelligence' }] });
    expect((await list()).plugins[0]).toMatchObject({ name: 'lsp', description: 'Code intelligence' });
  });

  it('finds plugins in the skills folder and those synced from claude.ai', async () => {
    await put(path.join(home, '.claude', 'skills', 'kit', '.claude-plugin', 'plugin.json'), { name: 'kit', version: '0.3.0' });
    await skill(path.join(home, '.claude', 'skills', 'kit'));
    await skill(path.join(home, '.claude', 'skills', 'plain'));
    const account = path.join(home, '.claude', 'plugins', 'synced', 'acct');
    await put(path.join(account, 'manifest.json'), { plugins: [{ name: 'work', description: 'From work', generation: 2 }, { name: 'gone', generation: 1 }] });
    await skill(path.join(account, 'work~g2', 'skills', 'a'));
    expect((await list()).plugins.map((p) => [p.id, p.version, p.from, p.description, p.brings.skills])).toEqual([
      ['claude:kit@skills-dir', '0.3.0', 'skills folder', '', 1],
      ['claude:work@synced', undefined, 'claude.ai', 'From work', 1],
    ]);
  });
});

describe('Codex', () => {
  const config = (text: string) => put(path.join(home, '.codex', 'config.toml'), text);
  const plugin = async (name: string, version: string, manifest: object) => {
    const root = path.join(home, '.codex', 'plugins', 'cache', 'mk', name, version);
    await put(path.join(root, '.codex-plugin', 'plugin.json'), { name, ...manifest });
    return root;
  };

  it('reads hooks.json, config.toml and notify, leaving out what Codex does not run', async () => {
    const file = path.join(home, '.codex', 'hooks.json');
    await put(file, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'a' }, { type: 'prompt', prompt: 'p' }, { type: 'command', command: 'off' }] }], stop: [run('snake')] } });
    await config(`notify = ["node", "${codexNotifyScriptPath()}", "7777"]\n[[hooks.PreToolUse]]\nmatcher = "Bash"\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "b"\n`
      + `[hooks.state."${file}:stop:0:0"]\ntrusted_hash = "sha256:c75a850480544f28d4a0e3e73be3b2659a93058c0746b3a82ad494187e86ecbc"\n[hooks.state."${file}:stop:0:2"]\nenabled = false\n`);
    const { hooks, problems } = await list();
    expect(hooks.map((h) => [h.event, h.when, h.command.split(' ')[0], h.owner, h.matcher])).toEqual([
      ['PreToolUse', 'Before a tool runs', 'b', 'you', 'Bash'],
      ['Stop', 'When the agent finishes', 'a', 'you', undefined],
      ['notify', 'When the agent finishes', 'node', 'strado', undefined],
    ]);
    expect(problems).toEqual(['Codex skips 1 of its hooks until you approve it. Type /hooks in Codex to look at it.']);
  });

  it('an approval holds for a hook in config.toml that has a timeout', async () => {
    const hash = codexHash({ event: 'Stop', group: 0, index: 0, type: 'command', command: 'a', entry: { type: 'command', command: 'a', timeout: 5 } });
    await config(`[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype = "command"\ncommand = "a"\ntimeout = 5\n[hooks.state."${path.join(home, '.codex', 'config.toml')}:stop:0:0"]\ntrusted_hash = "${hash}"\n`);
    const { hooks, problems } = await list();
    expect(hooks.map((h) => [h.command, h.waiting])).toEqual([['a', undefined]]);
    expect(problems).toEqual([]);
  });

  it("reads a project's own only once Codex trusts it, from the main checkout", async () => {
    const wt = await linkedWorktree();
    await put(path.join(project, '.codex', 'hooks.json'), { hooks: { Stop: [run('shared')] } });
    await put(path.join(wt, '.codex', 'hooks.json'), { hooks: { Stop: [run('not read')] } });
    const before = await list(wt);
    expect(before.hooks).toEqual([]);
    expect(before.problems[0]).toContain("doesn't trust this project");
    await config(`[projects."${project}"]\ntrust_level = "trusted"\n`);
    expect((await list(wt)).hooks.map((h) => [h.command, h.owner])).toEqual([['shared', 'project']]);
  });

  it('lists the plugins in config.toml from their newest folder', async () => {
    await config('[plugins."tools@mk"]\n[plugins."off@mk"]\nenabled = false\n[plugins."gone@mk"]\nenabled = true\n');
    await plugin('tools', '1.9.0', { description: 'old' });
    const root = await plugin('tools', '1.10.0', { version: '1.10.0', description: 'Long', interface: { displayName: 'Tools', shortDescription: 'Short' }, skills: './sk', hooks: { hooks: { Stop: [run('t')] } } });
    await skill(path.join(root, 'sk', 'deep', 'one')); await skill(path.join(root, 'skills', 'replaced'));
    await put(path.join(root, 'commands', 'x.md'), 'x');
    await put(path.join(root, 'hooks', 'hooks.json'), { hooks: { Stop: [run('replaced')] } });
    await put(path.join(root, '.mcp.json'), { mcpServers: { a: { command: 'x' } } });
    const off = await plugin('off', '1.0.0', {});
    await put(path.join(off, 'hooks', 'hooks.json'), { hooks: { Stop: [run('off')] } });
    await put(path.join(off, 'hooks.json'), { hooks: { Stop: [run('root file')] } });
    const { hooks, plugins, problems } = await list();
    expect(plugins).toEqual([
      { id: 'codex:tools@mk', agent: 'codex', name: 'Tools', description: 'Short', version: '1.10.0', from: 'mk', enabled: true, brings: { skills: 1, hooks: 1, commands: 0, mcp: 1 }, canToggle: true, canRemove: true },
      { id: 'codex:off@mk', agent: 'codex', name: 'off', description: '', version: '1.0.0', from: 'mk', enabled: false, brings: { skills: 0, hooks: 1, commands: 0, mcp: 0 }, canToggle: true, canRemove: true },
    ]);
    expect(hooks.map((h) => [h.command, h.from])).toEqual([['t', 'tools']]);
    expect(problems).toEqual(["The Codex plugin gone@mk is in config.toml, but it isn't installed."]);
  });

  it('picks the version folder Codex uses when the names are not versions', async () => {
    await config('[plugins."tools@mk"]\n');
    await plugin('tools', '9ab1', { description: 'used' }); await plugin('tools', '10ff', { description: 'left over' });
    expect((await list()).plugins[0]!.description).toBe('used');
  });

  it('says that account plugins cannot be told on from off', async () => {
    await fs.mkdir(path.join(home, '.codex', 'plugins', 'cache', 'openai-curated-remote', 'pages', '1.0.0'), { recursive: true });
    const { plugins, problems } = await list();
    expect(plugins).toEqual([]);
    expect(problems[0]).toContain('1 Codex plugin comes from your ChatGPT account');
  });
});

describe('OpenCode', () => {
  it('lists configured and dropped-in plugins, never as hooks', async () => {
    const root = path.join(home, '.config', 'opencode');
    await put(path.join(root, 'opencode.jsonc'), '{ // mine\n "plugins": ["@acme/tools@1.2.0", {"package": "opencode-x"}, "off-one", "-off-one"], "plugin": [["old-form", {}]], }');
    await put(path.join(root, 'plugin', 'mine.ts'), ''); await put(path.join(root, 'plugin', 'notes.md'), '');
    await put(path.join(project, '.opencode', 'plugins', 'pack', 'package.json'), { name: 'pack', version: '2.0.0', description: 'A pack' });
    await put(path.join(project, '.opencode', 'plugin', 'strado-opencode-status.js'), '');
    const { hooks, plugins, problems } = await list(project);
    expect(hooks).toEqual([]);
    expect(problems).toEqual([]);
    expect(plugins.map((p) => [p.name, p.version, p.from, p.enabled])).toEqual([
      ['old-form', undefined, 'npm', true], ['@acme/tools', '1.2.0', 'npm', true], ['opencode-x', undefined, 'npm', true], ['off-one', undefined, 'npm', false],
      ['mine', undefined, '~/.config/opencode/plugin', true],
      ['strado-opencode-status', undefined, 'Strado', true],
      ['pack', '2.0.0', path.join(project, '.opencode', 'plugins'), true],
    ]);
  });
});

describe('Pi', () => {
  const root = () => path.join(home, '.pi', 'agent');
  it('lists extensions and packages, with those turned off', async () => {
    await put(path.join(root(), 'settings.json'), {
      packages: ['npm:@acme/pi-tools@1.0.0', { source: 'git:github.com/a/b@v1', skills: [] }, 'npm:missing'],
      extensions: ['-extensions/off.ts', '!**/old-*.ts', '+extensions/old-kept.ts', 'builtin:mcp'],
    });
    for (const f of ['on.ts', 'off.ts', 'old-gone.ts', 'old-kept.ts', 'types.d.ts', 'readme.md', 'folder/index.ts', 'empty/x.txt']) await put(path.join(root(), 'extensions', f), '');
    const npm = path.join(root(), 'npm', 'node_modules', '@acme', 'pi-tools');
    await put(path.join(npm, 'package.json'), { name: '@acme/pi-tools', version: '1.0.0', description: 'Tools', pi: { skills: ['./res/skills'], prompts: ['./res/prompts/*.md'] } });
    await skill(path.join(npm, 'res', 'skills', 'a')); await put(path.join(npm, 'res', 'prompts', 'p.md'), '');
    await skill(path.join(root(), 'git', 'github.com', 'a', 'b', 'skills', 'z'));
    const { hooks, plugins, problems } = await list();
    expect(hooks).toEqual([]);
    expect(plugins.map((p) => [p.name, p.version, p.from, p.enabled, p.brings.skills, p.brings.commands])).toEqual([
      ['@acme/pi-tools', '1.0.0', 'npm', true, 1, 1], ['a/b', undefined, 'github.com', true, 0, 0],
      ...[['folder', true], ['off', false], ['old-gone', false], ['old-kept', true], ['on', true]].map(([n, on]) => [n, undefined, '~/.pi/agent/extensions', on, 0, 0]),
    ]);
    expect(problems).toEqual(["The Pi package npm:missing is in ~/.pi/agent/settings.json, but it isn't installed."]);
  });

  it('reads **/ in a pattern as folders, not as part of a name', async () => {
    await put(path.join(root(), 'settings.json'), { extensions: ['!**/x.ts'] });
    for (const f of ['x.ts', 'foox.ts']) await put(path.join(root(), 'extensions', f), '');
    expect((await list()).plugins.map((p) => [p.name, p.enabled])).toEqual([['foox', true], ['x', false]]);
  });

  it("waits for the project to be trusted, by it or a folder above", async () => {
    await put(path.join(project, '.pi', 'extensions', 'ours.ts'), '');
    const before = await list(project);
    expect(before.plugins).toEqual([]);
    expect(before.problems[0]).toContain("Pi doesn't trust this project");
    await put(path.join(root(), 'trust.json'), { [tmp]: true });
    expect((await list(project)).plugins.map((p) => p.name)).toEqual(['ours']);
    await put(path.join(root(), 'trust.json'), { [tmp]: true, [project]: false });
    expect((await list(project)).plugins).toEqual([]);
  });
});
