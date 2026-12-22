import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, buildDeps } from '../../src/app';
import { registerAgentSkillsRoutes } from '../../src/routes/agentSkills';
import type { Skill } from '../../src/services/skills/types';

vi.mock('../../src/services/toolCheck', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/toolCheck')>()),
  checkTools: async () => [{ id: 'codex', found: true }, { id: 'pi', found: false }],
}));

let tmp: string, home: string, worktree: string;
let app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'api-skills-')));
  home = path.join(tmp, 'home'); worktree = path.join(tmp, 'repo');
  await fs.mkdir(home); await fs.mkdir(worktree);
  execFileSync('git', ['init', '-q', worktree]);
  const deps = await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'state'), agentHomeDir: home });
  app = await buildApp(deps);
  await app.inject({ method: 'POST', url: '/api/w/default/repos', payload: {
    id: 'repo', name: 'repo', path: worktree, projectSubdir: null, startCommand: 'true', defaultPort: 9100, editor: 'code',
  } });
});
afterEach(async () => { await app.close(); await fs.rm(tmp, { recursive: true, force: true }); });

const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api/agent-skills${url}`, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const create = (o: object = {}) => call('POST', '', { name: 'tidy', description: 'Use when: "tidying"', instructions: 'Tidy.', agents: ['codex'], ...o });
const wt = () => `?worktree=${encodeURIComponent(worktree)}`;
const on = (s: Skill) => s.agents.filter((a) => a.on).map((a) => a.id);
const isLink = (p: string) => fs.lstat(p).then((s) => s.isSymbolicLink(), () => false);
const there = (p: string) => fs.lstat(p).then(() => true, () => false);

describe('list', () => {
  it('names the four agents', async () => {
    const { body } = await call('GET', '');
    expect(body).toEqual({ skills: [], agents: [
      { id: 'claude', label: 'Claude Code', installed: false }, { id: 'codex', label: 'Codex', installed: true },
      { id: 'opencode', label: 'OpenCode', installed: false }, { id: 'pi', label: 'Pi', installed: false }] });
  });
  it('refuses a folder Strado does not know', async () => {
    expect((await call('GET', `?worktree=${encodeURIComponent(home)}`)).status).toBe(404);
    expect((await call('GET', `?worktree=${encodeURIComponent(`${worktree}/../home`)}`)).status).toBe(400);
    expect((await create({ worktree: home })).status).toBe(404);
    expect(await fs.readdir(home)).toEqual([]);
  });
});

describe('create', () => {
  it.each([
    [['codex'], '.codex/skills', [], ['codex']],
    [['opencode'], '.config/opencode/skills', [], ['opencode']],
    [['pi', 'opencode', 'codex'], '.agents/skills', [], ['codex', 'opencode', 'pi']],
    [['codex', 'pi'], '.codex/skills', ['.pi/agent/skills'], ['codex', 'pi']],
    [['claude'], '.claude/skills', [], ['claude', 'opencode']],
    [['claude', 'codex', 'opencode', 'pi'], '.claude/skills', ['.codex/skills', '.pi/agent/skills'], ['claude', 'codex', 'opencode', 'pi']],
  ])('for %j', async (agents, holder, links, want) => {
    const { status, body } = await create({ agents });
    expect(status).toBe(200);
    expect(body.skill).toMatchObject({ name: 'tidy', description: 'Use when: "tidying"', source: 'personal', editable: true, dir: path.join(home, holder, 'tidy') });
    expect(body.skill.problem).toBeUndefined();
    expect(on(body.skill)).toEqual(want);
    for (const l of links) expect(await isLink(path.join(home, l, 'tidy'))).toBe(true);
    expect((await call('GET', '')).body.skills).toHaveLength(1);
  });

  it('writes a project skill in the project, with links that move with it', async () => {
    const { body } = await create({ agents: ['claude', 'codex'], worktree });
    expect(body.skill).toMatchObject({ source: 'project', from: 'repo', dir: path.join(worktree, '.claude/skills/tidy') });
    expect(await fs.readlink(path.join(worktree, '.codex/skills/tidy'))).toBe('../../.claude/skills/tidy');
    expect(await fs.readdir(home)).toEqual([]);
  });

  it.each([
    [{ name: 'Tidy' }], [{ name: 'a--b' }], [{ name: '-a' }], [{ name: '../a' }], [{ name: 'a'.repeat(65) }], [{ name: 'synced' }],
    [{ description: ' ' }], [{ description: 'x'.repeat(1025) }], [{ agents: [] }], [{ agents: ['x'] }], [{ instructions: 'x'.repeat(1024 * 1024 + 1) }],
  ])('refuses a wrong field', async (o) => {
    expect((await create(o)).status).toBe(400);
    expect(await fs.readdir(home)).toEqual([]);
  });

  it('refuses a name that is taken, even by a dead link', async () => {
    await create();
    expect((await create({ agents: ['pi'] })).body.error).toMatchObject({ code: 'CONFLICT' });
    await fs.mkdir(path.join(home, '.pi/agent/skills'), { recursive: true });
    await fs.symlink('/nowhere', path.join(home, '.pi/agent/skills/dead'));
    expect((await create({ name: 'dead', agents: ['codex', 'pi'] })).status).toBe(409);
    expect(await there(path.join(home, '.codex/skills/dead'))).toBe(false);
  });

  it('leaves nothing behind when a link can\'t be made', async () => {
    await fs.mkdir(path.join(home, '.pi/agent'), { recursive: true });
    await fs.writeFile(path.join(home, '.pi/agent/skills'), 'a file');
    expect((await create({ agents: ['codex', 'pi'] })).status).toBe(400);
    expect(await there(path.join(home, '.codex/skills/tidy'))).toBe(false);
  });

  it('does not write through a project folder that leads out', async () => {
    await fs.mkdir(path.join(tmp, 'out')); await fs.symlink(path.join(tmp, 'out'), path.join(worktree, '.codex'));
    expect((await create({ worktree })).status).toBe(400);
    expect(await fs.readdir(path.join(tmp, 'out'))).toEqual([]);
  });
});

describe('read and save', () => {
  it('saves over the text it was opened with, and only that', async () => {
    const { id, dir } = (await create()).body.skill as Skill;
    await fs.mkdir(path.join(dir, 'scripts')); await fs.writeFile(path.join(dir, 'scripts/a.sh'), ''); await fs.symlink('/etc/hosts', path.join(dir, 'hosts'));
    const opened = (await call('GET', `/${id}`)).body;
    expect(opened.files).toEqual(['SKILL.md', 'scripts/a.sh']);
    const text = opened.text.replace('Tidy.', 'Tidy up.');
    const saved = await call('PUT', `/${id}`, { text, rev: opened.rev });
    expect(saved.body).toMatchObject({ text, skill: { id } });
    expect(saved.body.files).toEqual(opened.files);
    const again = await call('PUT', `/${id}`, { text: opened.text, rev: opened.rev });
    expect(again).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
    expect(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8')).toBe(text);
    // Its copies of older text are not another skill to anyone.
    expect((await call('GET', '')).body.skills).toHaveLength(1);
  });

  it('refuses text agents can\'t load, in words', async () => {
    const { id } = (await create()).body.skill;
    const { rev } = (await call('GET', `/${id}`)).body;
    for (const text of ['no front', '---\nname: a\n---\n', '---\ndescription: a: b\n---\n']) {
      expect((await call('PUT', `/${id}`, { text, rev })).body.error).toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/SKILL\.md/) });
    }
    const marked = await call('PUT', `/${id}`, { text: '\uFEFF---\ndescription: a\n---\n', rev });
    expect(marked.body.skill.problem).toBeUndefined();
  });

  it('lets a folder without SKILL.md get one', async () => {
    const dir = path.join(home, '.pi/agent/skills/bare'); await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'a.txt'), '');
    const { id } = (await call('GET', '')).body.skills[0];
    const { rev, text } = (await call('GET', `/${id}`)).body;
    expect(text).toBe('');
    expect(on((await call('PUT', `/${id}`, { text: '---\ndescription: a\n---\n', rev })).body.skill)).toEqual(['pi']);
  });

  it('keeps out of what is not the person\'s own, and out of made-up ids', async () => {
    const dir = path.join(home, '.codex/skills/.system/x'); await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'SKILL.md'), '---\ndescription: a\n---\n');
    const { id } = (await call('GET', '')).body.skills[0];
    const { rev, text } = (await call('GET', `/${id}`)).body;
    expect((await call('PUT', `/${id}`, { text: `${text}b`, rev })).status).toBe(400);
    expect((await call('DELETE', `/${id}`)).status).toBe(400);
    expect((await call('PUT', `/${id}/agents/pi`, { on: true })).status).toBe(400);
    for (const bad of ['nope', encodeURIComponent('../../etc'), encodeURIComponent(dir)]) expect((await call('GET', `/${bad}`)).status).toBe(404);
  });

  it('does not show a file outside the skill', async () => {
    await fs.writeFile(path.join(tmp, 'secret'), 'hush'); const dir = path.join(worktree, '.claude/skills/a');
    await fs.mkdir(dir, { recursive: true }); await fs.symlink(path.join(tmp, 'secret'), path.join(dir, 'SKILL.md'));
    const { id } = (await call('GET', wt())).body.skills[0];
    const res = await call('GET', `/${id}${wt()}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('hush');
  });
});

describe('switch and remove', () => {
  it('adds and takes away only a link', async () => {
    const { id, dir } = (await create()).body.skill;
    const pi = path.join(home, '.pi/agent/skills/tidy');
    expect(on((await call('PUT', `/${id}/agents/pi`, { on: true })).body.skill)).toEqual(['codex', 'pi']);
    expect(await fs.readlink(pi)).toBe(dir);
    expect(on((await call('PUT', `/${id}/agents/claude`, { on: true })).body.skill)).toEqual(['claude', 'codex', 'opencode', 'pi']);
    const off = (await call('PUT', `/${id}/agents/pi`, { on: false })).body.skill;
    expect(on(off)).toEqual(['claude', 'codex', 'opencode']);
    expect(await there(pi)).toBe(false);
    const stuck = await call('PUT', `/${id}/agents/codex`, { on: false });
    expect(stuck).toMatchObject({ status: 400, body: { error: { message: off.agents[1].fixed } } });
    expect(await there(path.join(dir, 'SKILL.md'))).toBe(true);
  });

  it('mends a link that went through the one taken away', async () => {
    const real = path.join(tmp, 'ext/a'); await fs.mkdir(real, { recursive: true }); await fs.writeFile(path.join(real, 'SKILL.md'), '---\nname: a\ndescription: a\n---\n');
    const [codex, pi] = ['.codex/skills', '.pi/agent/skills'].map((d) => path.join(home, d, 'a'));
    for (const p of [codex!, pi!]) await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.symlink(real, codex!); await fs.symlink(codex!, pi!);
    const { id } = (await call('GET', '')).body.skills[0];
    expect(on((await call('PUT', `/${id}/agents/codex`, { on: false })).body.skill)).toEqual(['pi']);
    expect(await fs.realpath(pi!)).toBe(real);
  });

  it('does not take over a name another skill has', async () => {
    const { id } = (await create()).body.skill;
    const other = path.join(home, '.pi/agent/skills/tidy'); await fs.mkdir(other, { recursive: true }); await fs.writeFile(path.join(other, 'SKILL.md'), '---\nname: other\ndescription: a\n---\n');
    expect((await call('PUT', `/${id}/agents/pi`, { on: true })).status).toBe(400);
    expect(await isLink(other)).toBe(false);
  });

  it('moves a removed skill out of every agent\'s sight, links and all', async () => {
    for (const where of ['', wt()]) {
      const { id, dir } = (await create({ agents: ['claude', 'codex', 'pi'], ...(where ? { worktree } : {}) })).body.skill;
      const { status, body } = await call('DELETE', `/${id}${where}`);
      expect(status).toBe(200);
      expect(body.backup.startsWith(path.join(tmp, 'state/skill-backups/tidy.'))).toBe(true);
      expect(await there(path.join(body.backup, 'SKILL.md'))).toBe(true);
      expect(await there(dir)).toBe(false);
      for (const d of ['.codex/skills', where ? '.pi/skills' : '.pi/agent/skills']) expect(await there(path.join(where ? worktree : home, d, 'tidy'))).toBe(false);
      expect((await call('GET', where)).body.skills).toEqual([]);
    }
  });
});

it('hands every call for another machine to its runner, without the host', async () => {
  const fetch = vi.fn(async () => ({ ok: 1 }));
  const bare = Fastify();
  bare.decorate('deps', { bus: { on: () => undefined }, agentHomeDir: home } as never);
  await registerAgentSkillsRoutes(bare as never, { runnerFetch: { fetch } as never });
  const body = { name: 'a', description: 'b', instructions: 'c', agents: ['pi'] };
  await bare.inject({ method: 'GET', url: '/api/agent-skills?host=r1&worktree=%2Fx' });
  await bare.inject({ method: 'POST', url: '/api/agent-skills?host=r1', payload: body });
  await bare.inject({ method: 'PUT', url: '/api/agent-skills/i/agents/pi?host=r1', payload: { on: true } });
  await bare.inject({ method: 'DELETE', url: '/api/agent-skills/i?host=r1' });
  expect(fetch.mock.calls).toEqual([
    ['r1', '/api/agent-skills?worktree=%2Fx'], ['r1', '/api/agent-skills', { method: 'POST', body }],
    ['r1', '/api/agent-skills/i/agents/pi', { method: 'PUT', body: { on: true } }], ['r1', '/api/agent-skills/i', { method: 'DELETE' }],
  ]);
  await bare.close();
});
