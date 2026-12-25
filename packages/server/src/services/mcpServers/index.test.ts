import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcp, editMcp, listMcp, removeMcp, switchMcp } from './index.js';
import { parseToml } from './toml.js';
import type { McpAgentId, McpList, McpServer } from './types.js';

let home: string, worktree: string;
const F = { claude: '.claude.json', settings: '.claude/settings.json', codex: '.codex/config.toml', opencode: '.config/opencode/opencode.json', opencodec: '.config/opencode/opencode.jsonc', pi: '.pi/agent/mcp.json' };
const at = (f: string) => path.join(home, f);
const put = (f: string, text: unknown, mode = 0o600) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode }); };
const text = (f: string) => fs.readFileSync(at(f), 'utf8');
const json = (f: string) => JSON.parse(text(f));
const list = (wt?: string): Promise<McpList> => listMcp({ home, worktree: wt }, () => true);
const server = async (name: string, source = 'yours', wt?: string): Promise<McpServer> => (await list(wt)).servers.find((s) => s.name === name && s.source === source)!;
const use = (s: McpServer, id: McpAgentId) => s.agents.find((a) => a.id === id)!;
const states = (s: McpServer) => s.agents.map((a) => a.state).join(' ');
const SECRET = 'invented-Secret-9f8e7d';
const ctx = () => ({ home });

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-home-')); worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-wt-')); });
afterEach(() => { for (const d of [home, worktree]) fs.rmSync(d, { recursive: true, force: true }); });

const LOCAL = { kind: 'local' as const, command: { text: 'npx' }, args: [{ text: '-y' }, { text: 'docs-mcp' }], env: [{ name: 'API_KEY', value: { text: SECRET } }] };
const REMOTE = { kind: 'remote' as const, transport: 'http' as const, url: { text: 'https://mcp.example.com/mcp' }, headers: [{ name: 'Authorization', value: { text: 'Bearer ${DOCS_TOKEN}' } }] };
const ALL: McpAgentId[] = ['claude', 'codex', 'opencode', 'pi'];

describe('listing', () => {
  it('shows only Strado’s own in an empty home, and creates nothing', async () => {
    const l = await list();
    expect(l.servers.map((s) => [s.name, s.source, !!s.locked])).toEqual([['strado', 'strado', true]]);
    expect(l.agents.map((a) => a.file)).toEqual(['~/.claude.json', '~/.codex/config.toml', '~/.config/opencode/opencode.json', '~/.pi/agent/mcp.json']);
    expect(fs.readdirSync(home)).toEqual([]);
  });
  it('puts one server from four files in one row, and no secret anywhere', async () => {
    put(F.claude, { mcpServers: { docs: { type: 'stdio', command: 'npx', args: ['--token', SECRET], env: { K: SECRET } } } });
    put(F.codex, `[mcp_servers.docs]\ncommand = "npx"\nargs = ["--token", "${SECRET}"]\nenabled = false\nstartup_timeout_sec = 9\n[mcp_servers.docs.env]\nK = "${SECRET}"\n`);
    put(F.opencodec, `{ // mine\n "mcp": { "docs": { "type": "local", "command": ["npx", "--token", "${SECRET}"], "environment": { "K": "${SECRET}" }, "enabled": true } } }`);
    put(F.pi, { mcpServers: { docs: { command: 'npx', args: ['--token', 'other'], env: { K: SECRET } } } });
    const s = await server('docs');
    expect(states(s)).toBe('on off on on');
    expect(s.agents.map((a) => !!a.different)).toEqual([false, false, false, true]);
    expect(use(s, 'codex').extras).toEqual(['startup_timeout_sec']);
    expect(JSON.stringify(await list())).not.toContain(SECRET);
  });
  it('reads both of OpenCode’s shapes, and says when one is set twice', async () => {
    put(F.opencode, { mcp: { timeout: 5, old: { type: 'remote', url: 'https://a.dev', enabled: false }, just: { enabled: false }, servers: { fresh: { type: 'remote', url: 'https://b.dev', disabled: true } } } });
    put(F.opencodec, { mcp: { fresh: { type: 'remote', url: 'https://c.dev' } } });
    expect((await list()).servers.filter((s) => s.source === 'yours').map((s) => s.name)).toEqual(['fresh', 'old']);
    expect(use(await server('old'), 'opencode').state).toBe('off');
    expect(use(await server('fresh'), 'opencode').fixed).toMatch(/set twice/);
    const r = await removeMcp(ctx(), 'fresh', ['opencode']);
    expect(r.results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/set twice/) });
  });
  it('reports a broken file without quoting it, and doesn’t call its servers absent', async () => {
    put(F.claude, { mcpServers: { docs: { command: 'x' } } });
    put(F.codex, `[mcp_servers.a]\ncommand = "x"\nenv = { K = "${SECRET} }\n`);
    put(F.pi, `{ "mcpServers": { "a": ${SECRET} } }`);
    const l = await list();
    expect(l.agents[1]!.problem).toBe('~/.codex/config.toml has a mistake on line 3: a string is never closed.');
    expect(l.agents[3]!.problem).toBe('~/.pi/agent/mcp.json has a mistake on line 1.');
    expect(states(l.servers[0]!)).toBe('on unknown absent unknown');
    expect(JSON.stringify(l)).not.toContain(SECRET);
    const before = [text(F.codex), text(F.pi)];
    const r = await createMcp(ctx(), { name: 'new', settings: LOCAL, agents: ALL });
    expect(r.results.map((x) => x.ok)).toEqual([true, false, true, false]);
    expect([text(F.codex), text(F.pi)]).toEqual(before);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
  it('hides Strado’s own entries from the person’s', async () => {
    put(F.claude, { mcpServers: { 'strado-preview': { command: 'node', args: ['/a/preview-mcp.cjs'] } }, projects: { [worktree]: { mcpServers: { strado: { command: 'node', args: ['/a/strado-mcp.mjs'] } } } } });
    expect((await list(worktree)).servers.map((s) => s.id)).toEqual(['strado']);
    const r = await removeMcp(ctx(), 'strado-preview', ['claude']);
    expect(r.results[0]).toEqual({ agent: 'claude', ok: false, error: 'Strado’s own entry can’t be changed.' });
    expect(json(F.claude).mcpServers).toHaveProperty('strado-preview');
  });
  it('shows a project’s servers, locked, and what the project turns off', async () => {
    const wt = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(worktree, f)), { recursive: true }); fs.writeFileSync(path.join(worktree, f), t); };
    put(F.claude, { mcpServers: { mine: { command: 'x' } }, projects: { [worktree]: { mcpServers: { here: { command: 'h' } }, disabledMcpServers: ['mine'], disabledMcpjsonServers: ['no'] } } });
    put(F.codex, '[mcp_servers.mine]\ncommand = "x"\n');
    wt('.mcp.json', '{"mcpServers":{"shared":{"command":"s"},"no":{"command":"n"}}}');
    wt('.codex/config.toml', '[mcp_servers.mine]\nenabled = false\n[mcp_servers.shared]\ncommand = "t"\n');
    wt('opencode.json', '{ bad');
    const l = await list(worktree);
    const p = l.servers.filter((s) => s.source === 'project');
    expect(p.map((s) => [s.name, states(s)])).toEqual([['here', 'on absent absent absent'], ['no', 'off absent absent absent'], ['shared', 'on on absent absent']]);
    expect(p.every((s) => s.locked && s.from === path.basename(worktree) && s.agents.every((a) => a.fixed && !a.rev))).toBe(true);
    expect(use(p[2]!, 'codex').different).toBe(true);
    const mine = l.servers.find((s) => s.name === 'mine')!;
    expect(use(mine, 'claude').note).toMatch(/\/mcp/);
    expect(use(mine, 'codex').note).toBe('Turned off in this project, by .codex/config.toml.');
    expect(l.problems).toHaveLength(1);
    expect((await list()).servers.some((s) => s.source === 'project')).toBe(false);
  });
  it('shows plugins’ servers, locked', async () => {
    put(F.settings, { enabledPlugins: { 'a@m': true, 'b@m': false } });
    put('.claude/plugins/installed_plugins.json', { version: 2, plugins: { 'a@m': [{ installPath: at('pa') }], 'b@m': [{ installPath: at('pb') }] } });
    put('pa/.mcp.json', { one: { command: 'x' } });
    put('pb/.claude-plugin/plugin.json', { mcpServers: './more.json' });
    put('pb/more.json', { mcpServers: { two: { type: 'http', url: 'https://t.dev' } } });
    put(F.codex, '[plugins."c@m"]\nenabled = true\n[plugins."../x@.."]\nenabled = true\n');
    put('.codex/plugins/cache/m/c/1/.mcp.json', { mcpServers: { three: { command: 'z', enabled: false } } });
    const p = (await list()).servers.filter((s) => s.source === 'plugin');
    expect(p.map((s) => [s.name, s.from, states(s), !!s.locked])).toEqual([['one', 'a', 'on absent absent absent', true], ['three', 'c', 'absent off absent absent', true], ['two', 'b', 'off absent absent absent', true]]);
  });
});

describe('which plugin copy is in use', () => {
  const plugins = async (wt?: string) => (await list(wt)).servers.filter((s) => s.source === 'plugin').map((s) => `${s.name} ${states(s)}`);
  it('Codex: "local", else the highest version, whatever the dates or loose files say', async () => {
    put(F.codex, '[plugins."c@m"]\nenabled = true\n');
    const cache = '.codex/plugins/cache/m/c';
    for (const v of ['2.0.0', '10.0.0', '1.0.0']) put(`${cache}/${v}/.mcp.json`, { mcpServers: { [`v${v}`]: { command: 'z' } } });
    put(`${cache}/.DS_Store`, 'x');
    for (const [i, v] of ['10.0.0', '2.0.0', '1.0.0', '.DS_Store'].entries()) fs.utimesSync(at(`${cache}/${v}`), i, 1000 + i);
    expect(await plugins()).toEqual(['v10.0.0 absent on absent absent']);
    put(`${cache}/local/.mcp.json`, { mcpServers: { dev: { command: 'z' } } });
    expect(await plugins()).toEqual(['dev absent on absent absent']);
  });
  it('Claude: a project\'s own install and switch count there, and nowhere else', async () => {
    put('.claude/plugins/installed_plugins.json', { plugins: { 'here@m': [{ installPath: at('p1'), projectPath: worktree }], 'all@m': [{ installPath: at('p2') }] } });
    put('p1/.mcp.json', { one: { command: 'x' } });
    put('p2/.mcp.json', { two: { command: 'x' } });
    put(F.settings, { enabledPlugins: { 'all@m': true } });
    fs.mkdirSync(path.join(worktree, '.claude'));
    fs.writeFileSync(path.join(worktree, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'here@m': true, 'all@m': true } }));
    fs.writeFileSync(path.join(worktree, '.claude/settings.local.json'), JSON.stringify({ enabledPlugins: { 'all@m': false } }));
    expect(await plugins(worktree)).toEqual(['one on absent absent absent', 'two off absent absent absent']);
    expect(await plugins()).toEqual(['two on absent absent absent']);
  });
});

describe('adding', () => {
  it('writes each agent’s own form, private, and reads back as one server', async () => {
    const r = await createMcp(ctx(), { name: 'docs', settings: LOCAL, agents: ALL });
    expect(r.results.map((x) => x.ok)).toEqual([true, true, true, true]);
    expect(json(F.claude)).toEqual({ mcpServers: { docs: { type: 'stdio', command: 'npx', args: ['-y', 'docs-mcp'], env: { API_KEY: SECRET } } } });
    expect(text(F.codex)).toBe(`[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-mcp"]\n\n[mcp_servers.docs.env]\nAPI_KEY = "${SECRET}"\n`);
    expect(json(F.opencode)).toEqual({ mcp: { docs: { type: 'local', command: ['npx', '-y', 'docs-mcp'], environment: { API_KEY: SECRET } } } });
    expect(json(F.pi)).toEqual({ mcpServers: { docs: { command: 'npx', args: ['-y', 'docs-mcp'], env: { API_KEY: SECRET } } } });
    for (const f of [F.claude, F.codex, F.opencode, F.pi]) expect(fs.statSync(at(f)).mode & 0o777).toBe(0o600);
    const s = await server('docs');
    expect([states(s), s.agents.some((a) => a.different)]).toEqual(['on on on on', false]);
  });
  it('converts ${VAR} for each, and says which agents can’t have it', async () => {
    await createMcp(ctx(), { name: 'web', settings: REMOTE, agents: ALL });
    expect(json(F.opencode).mcp.web.headers).toEqual({ Authorization: 'Bearer {env:DOCS_TOKEN}' });
    expect(parseToml(text(F.codex)).value).toEqual({ mcp_servers: { web: { url: 'https://mcp.example.com/mcp', bearer_token_env_var: 'DOCS_TOKEN' } } });
    const r = await createMcp(ctx(), { name: 'sse', settings: { ...REMOTE, transport: 'sse' }, agents: ALL });
    expect(r.results.map((x) => x.ok)).toEqual([true, false, false, false]);
    expect(use(await server('sse'), 'pi').fixed).toMatch(/SSE/);
  });
  it('leaves everything else in the files as it was', async () => {
    const jsonc = '{\n\t// keep me\n\t"theme": "x", /* and me */\n\t"mcp": {\n\t\t"a": { "type": "remote", "url": "https://a.dev" }, // a\n\t},\n}\n';
    const toml = '# top\nmodel = "m"\n\n[tui] # t\ntheme = "d"\n';
    put(F.opencodec, jsonc); put(F.codex, toml, 0o640);
    put(F.claude, { oauthAccount: { a: 1 }, projects: { '/x': { mcpServers: { l: { command: 'l' } } } } });
    await createMcp(ctx(), { name: 'web', settings: REMOTE, agents: ALL });
    expect(text(F.codex).startsWith(toml)).toBe(true);
    expect(fs.statSync(at(F.codex)).mode & 0o777).toBe(0o640);
    for (const line of ['\t// keep me', '"theme": "x", /* and me */', '{ "type": "remote", "url": "https://a.dev" }']) expect(text(F.opencodec)).toContain(line);
    expect(fs.existsSync(at(F.opencode))).toBe(false);
    expect(json(F.claude)).toMatchObject({ oauthAccount: { a: 1 }, projects: { '/x': { mcpServers: { l: { command: 'l' } } } } });
    expect(fs.readdirSync(at('.codex/.backups'))).toHaveLength(1);
  });
  it('refuses a name that is taken, reserved or odd, and settings that make no sense', async () => {
    put(F.pi, { mcpServers: { my_docs: { command: 'x' } } });
    const make = (name: string, settings: any = LOCAL, agents = ALL) => createMcp(ctx(), { name, settings, agents });
    await expect(make('my_docs')).rejects.toThrow(/already have/);
    for (const n of ['a b', '', '../x', 'strado', '__proto__', 'x'.repeat(65)]) await expect(make(n)).rejects.toThrow();
    for (const s of [{ ...LOCAL, command: { text: ' ' } }, { ...LOCAL, command: { text: 'npx -y x' } }, { ...REMOTE, url: { text: 'file:///etc' } }, { ...REMOTE, url: { text: 'nope' } },
      { ...LOCAL, env: [{ name: 'A=B', value: { text: 'x' } }] }, { ...LOCAL, args: [{ text: 'a••••' }] }, { ...LOCAL, args: [{ keep: '0' }] }, { ...REMOTE, headers: [{ name: 'X', value: { text: 'a\nb' } }] }]) await expect(make('ok', s)).rejects.toThrow();
    const r = await make('my-docs');
    expect(r.results.map((x) => x.ok)).toEqual([true, true, true, false]);
    expect((await make('workspace')).results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/Claude keeps/) });
    expect((await make('servers', LOCAL, ['opencode'])).results[0]!.ok).toBe(false);
  });
});

describe('switching', () => {
  beforeEach(async () => { await createMcp(ctx(), { name: 'docs', settings: LOCAL, agents: ['claude', 'codex', 'opencode'] }); });
  it.each(['claude', 'codex', 'opencode'] as const)('turns it off and on again in %s, and nowhere else', async (id) => {
    const before = text(F[id]);
    expect((await switchMcp(ctx(), 'docs', id, false)).results).toEqual([{ agent: id, ok: true }]);
    const s = await server('docs');
    expect(s.agents.filter((a) => a.state === 'off').map((a) => a.id)).toEqual([id]);
    await switchMcp(ctx(), 'docs', id, true);
    expect(states(await server('docs'))).toBe('on on on absent');
    if (id === 'claude') { expect(text(F.claude)).toBe(before); expect(json(F.settings)).toEqual({}); }
  });
  it('keeps other blocked servers and comments in Claude’s settings', async () => {
    put(F.settings, '{\n  // mine\n  "deniedMcpServers": [\n    { "serverName": "x" }, // no x\n    { "serverUrl": "https://y/*" }\n  ]\n}\n');
    await switchMcp(ctx(), 'docs', 'claude', false);
    expect(text(F.settings)).toContain('// no x');
    expect(use(await server('docs'), 'claude').state).toBe('off');
    await switchMcp(ctx(), 'docs', 'claude', true);
    expect(text(F.settings)).toContain('// no x');
    expect(text(F.settings)).toContain('"serverUrl": "https://y/*"');
    expect(text(F.settings)).not.toContain('docs');
  });
  it('copies the real values to an agent that doesn’t have it', async () => {
    expect((await switchMcp(ctx(), 'docs', 'pi', true)).results).toEqual([{ agent: 'pi', ok: true }]);
    expect(json(F.pi).mcpServers.docs.env.API_KEY).toBe(SECRET);
  });
  it('asks which copy when they differ, and says what stayed behind', async () => {
    fs.writeFileSync(at(F.codex), text(F.codex).replace('"npx"', '"uvx"\nstartup_timeout_sec = 3'));
    await expect(switchMcp(ctx(), 'docs', 'pi', true)).rejects.toThrow(/differ/);
    const r = await switchMcp(ctx(), 'docs', 'pi', true, 'codex');
    expect(r.results[0]).toMatchObject({ ok: true, note: expect.stringContaining('startup_timeout_sec') });
    expect(json(F.pi).mcpServers.docs.command).toBe('uvx');
  });
  it('uses OpenCode 2’s own switch in its own shape', async () => {
    put(F.opencode, { mcp: { servers: { docs: { type: 'remote', url: 'https://a.dev' } } } });
    await switchMcp(ctx(), 'docs', 'opencode', false);
    expect(json(F.opencode).mcp.servers.docs).toEqual({ type: 'remote', url: 'https://a.dev', disabled: true });
    await switchMcp(ctx(), 'docs', 'opencode', true);
    expect(json(F.opencode).mcp.servers.docs).toEqual({ type: 'remote', url: 'https://a.dev' });
    await createMcp(ctx(), { name: 'two', settings: REMOTE, agents: ['opencode'] });
    expect(Object.keys(json(F.opencode).mcp.servers)).toEqual(['docs', 'two']);
  });
});

describe('editing', () => {
  const revs = (s: McpServer, ids: McpAgentId[]) => ids.map((id) => ({ id, rev: use(s, id).rev! }));
  it('keeps secrets that weren’t touched, in every agent, and everything it doesn’t know', async () => {
    await createMcp(ctx(), { name: 'docs', settings: LOCAL, agents: ALL });
    fs.writeFileSync(at(F.codex), text(F.codex).replace('command = "npx"', 'command = "npx" # run\nstartup_timeout_sec = 20'));
    const s = await server('docs');
    const r = await editMcp(ctx(), 'docs', { from: 'claude', agents: revs(s, ALL), settings: { ...LOCAL, args: [{ keep: '0' }, { text: 'docs-mcp@2' }], env: [{ name: 'KEY2', value: { keep: 'API_KEY' } }, { name: 'MORE', value: { text: 'm' } }] } });
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(json(F.claude).mcpServers.docs).toEqual({ type: 'stdio', command: 'npx', args: ['-y', 'docs-mcp@2'], env: { KEY2: SECRET, MORE: 'm' } });
    expect(text(F.codex)).toContain('command = "npx" # run\nstartup_timeout_sec = 20\nargs = ["-y", "docs-mcp@2"]');
    expect(parseToml(text(F.codex)).value).toMatchObject({ mcp_servers: { docs: { env: { KEY2: SECRET, MORE: 'm' } } } });
    expect(states(await server('docs'))).toBe('on on on on');
  });
  it('is refused where the entry changed since, and only there', async () => {
    await createMcp(ctx(), { name: 'docs', settings: LOCAL, agents: ['claude', 'pi'] });
    const s = await server('docs');
    put(F.pi, { mcpServers: { docs: { command: 'mine' } } });
    const r = await editMcp(ctx(), 'docs', { from: 'claude', agents: revs(s, ['claude', 'pi']), settings: { ...LOCAL, env: [] } });
    expect(r.results.map((x) => x.ok)).toEqual([true, false]);
    expect(json(F.pi).mcpServers.docs).toEqual({ command: 'mine' });
    await expect(editMcp(ctx(), 'docs', { from: 'pi', agents: revs(s, ['pi']), settings: LOCAL })).rejects.toThrow(/changed in Pi/);
  });
  it('leaves Pi’s and Codex’s own writing alone where it means the same', async () => {
    put(F.pi, { mcpServers: { docs: { command: 'x', args: ['${literal}'], env: { A: '$TOKEN', B: '!op read b' } } } });
    const s = await server('docs');
    const shown = use(s, 'pi').settings!;
    expect(shown.kind === 'local' && shown.env).toEqual([{ name: 'A', from: 'TOKEN' }, { name: 'B' }]);
    await editMcp(ctx(), 'docs', { from: 'pi', agents: revs(s, ['pi']), settings: { kind: 'local', command: { text: 'y' }, args: [{ text: '${literal}' }], env: [{ name: 'A', value: { keep: 'A' } }, { name: 'B', value: { keep: 'B' } }] } });
    expect(json(F.pi).mcpServers.docs).toEqual({ command: 'y', args: ['${literal}'], env: { A: '$TOKEN', B: '!op read b' } });
  });
  it('leaves nothing of a local server when it becomes a remote one', async () => {
    put(F.codex, '[mcp_servers.docs]\ncommand = "x"\ncwd = "/tmp"\nenabled = false\n[mcp_servers.docs.env]\nA = "b"\n');
    await editMcp(ctx(), 'docs', { from: 'codex', agents: revs(await server('docs'), ['codex']), settings: REMOTE });
    expect(parseToml(text(F.codex)).value).toEqual({ mcp_servers: { docs: { url: 'https://mcp.example.com/mcp', bearer_token_env_var: 'DOCS_TOKEN', enabled: false } } });
  });
});

describe('removing', () => {
  it('takes it out of the chosen agents, with its switch', async () => {
    await createMcp(ctx(), { name: 'docs', settings: LOCAL, agents: ALL });
    await switchMcp(ctx(), 'docs', 'claude', false);
    expect((await removeMcp(ctx(), 'docs', ['claude', 'codex'])).results).toEqual([{ agent: 'claude', ok: true }, { agent: 'codex', ok: true }]);
    expect(states(await server('docs'))).toBe('absent absent on on');
    expect(json(F.settings)).toEqual({});
  });
  it('writes through a symlink, and loses nothing when many changes land at once', async () => {
    put('dots/config.toml', '# mine\n'); fs.mkdirSync(at('.codex')); fs.symlinkSync(at('dots/config.toml'), at(F.codex));
    await Promise.all(Array.from({ length: 12 }, (_, n) => createMcp(ctx(), { name: `s${n}`, settings: LOCAL, agents: ['codex', 'claude'] })));
    expect(fs.lstatSync(at(F.codex)).isSymbolicLink()).toBe(true);
    expect(Object.keys(parseToml(text(F.codex)).value.mcp_servers!)).toHaveLength(12);
    expect(Object.keys(json(F.claude).mcpServers)).toHaveLength(12);
    expect(text(F.codex).startsWith('# mine\n')).toBe(true);
  });
});
