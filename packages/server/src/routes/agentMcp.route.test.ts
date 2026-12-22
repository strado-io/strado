import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, buildDeps } from '../app.js';
import { exec } from '../shell.js';
import { registerAgentMcpRoutes } from './agentMcp.js';

vi.mock('../services/toolCheck.js', async (original) => ({ ...(await original<object>()), checkTools: async () => [{ id: 'claude', found: true }, { id: 'pi', found: false }] }));

let tmp: string, home: string, repo: string;
let app: Awaited<ReturnType<typeof buildApp>>;
const headers = { host: '127.0.0.1:7877' };
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url: `/api/agent-mcp${url}`, payload, headers });
const settings = { kind: 'local', command: { text: 'npx' }, args: [], env: [{ name: 'K', value: { text: 'invented-value' } }] };

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-route-')));
  home = path.join(tmp, 'home'); repo = path.join(tmp, 'repo');
  await fs.mkdir(home); await fs.mkdir(repo);
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  app = await buildApp(await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'state'), agentHomeDir: home }));
  const res = await app.inject({ method: 'POST', url: '/api/w/default/repos', headers, payload: { id: 'r', name: 'R', path: repo, projectSubdir: null, startCommand: 'true', defaultPort: 9100, editor: 'code' } });
  expect(res.statusCode).toBeLessThan(300);
});
afterEach(async () => { await app.close(); await fs.rm(tmp, { recursive: true, force: true }); });

describe('/api/agent-mcp', () => {
  it('adds, lists, switches, edits and removes', async () => {
    expect((await call('POST', '', { name: 'docs', settings, agents: ['claude', 'pi'] })).json()).toEqual({ results: [{ agent: 'claude', ok: true }, { agent: 'pi', ok: true }] });
    const list = await call('GET', '');
    expect(list.body).not.toContain('invented-value');
    expect(list.json().agents.map((a: any) => a.installed)).toEqual([true, false, false, false]);
    const { rev } = list.json().servers.find((s: any) => s.name === 'docs').agents[3];
    expect((await call('PUT', '/docs/agents/pi', { on: false })).json().results[0].ok).toBe(true);
    const edit = await call('PUT', '/docs', { from: 'pi', agents: [{ id: 'pi', rev }], settings: { ...settings, command: { text: 'uvx' }, env: [{ name: 'K', value: { keep: 'K' } }] } });
    expect(edit.json().results).toEqual([{ agent: 'pi', ok: true }]);
    expect(JSON.parse(await fs.readFile(path.join(home, '.pi/agent/mcp.json'), 'utf8'))).toEqual({ mcpServers: { docs: { command: 'uvx', args: [], env: { K: 'invented-value' }, enabled: false } } });
    expect((await call('DELETE', '/docs?agents=claude,pi')).json().results).toHaveLength(2);
    expect((await call('GET', '')).json().servers.map((s: any) => s.name)).toEqual(['strado']);
  });
  it('takes only projects Strado knows, spelled plainly', async () => {
    expect((await call('GET', `?worktree=${encodeURIComponent(repo)}`)).statusCode).toBe(200);
    for (const w of [tmp, `${repo}/../home`, `${repo}/`, '/etc']) expect((await call('GET', `?worktree=${encodeURIComponent(w)}`)).statusCode).toBe(404);
  });
  it('answers a bad body without repeating it', async () => {
    for (const body of [{ name: 'x', settings: { ...settings, args: 'invented-value' }, agents: ['claude'] }, { name: 'x', settings, agents: ['invented-value'] }, { name: 'x', settings: { ...settings, args: [{ text: 'invented-value•••' }] }, agents: ['claude'] }]) {
      const res = await call('POST', '', body);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('invented-value');
    }
    expect((await call('PUT', '/docs/agents/nope', { on: true })).statusCode).toBe(400);
    expect((await call('DELETE', '/docs')).statusCode).toBe(400);
  });
  it('hands everything for another machine to it, without `host`', async () => {
    const fetch = vi.fn(async () => ({ results: [] }));
    const one = Fastify();
    one.decorate('deps', { bus: { on: () => {} } } as never);
    await registerAgentMcpRoutes(one, { runnerFetch: { fetch } as never });
    await one.inject({ method: 'GET', url: '/api/agent-mcp?host=r1&worktree=%2Fw' });
    await one.inject({ method: 'POST', url: '/api/agent-mcp?host=r1', payload: { name: 'a', settings, agents: ['pi'] } });
    await one.inject({ method: 'PUT', url: '/api/agent-mcp/a%20b/agents/pi?host=r1', payload: { on: true } });
    await one.inject({ method: 'DELETE', url: '/api/agent-mcp/a?agents=pi&host=r1' });
    expect(fetch.mock.calls.map((c: any[]) => [c[0], c[1], c[2]?.method])).toEqual([
      ['r1', '/api/agent-mcp?worktree=%2Fw', undefined], ['r1', '/api/agent-mcp', 'POST'], ['r1', '/api/agent-mcp/a%20b/agents/pi', 'PUT'], ['r1', '/api/agent-mcp/a?agents=pi', 'DELETE']]);
    expect(await fs.readdir(home)).toEqual([]);
    await one.close();
  });
});
