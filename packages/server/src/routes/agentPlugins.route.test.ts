import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, toResponse } from '../errors.js';
import { PATIENCE, registerAgentPluginsRoutes } from './agentPlugins.js';

let tmp: string, home: string, app: FastifyInstance;
const fetch = vi.fn();
const before = { SHELL: process.env.SHELL, PATH: process.env.PATH, quietMs: PATIENCE.quietMs };
const fake = async (name: string, script: string) => { await fs.mkdir(path.join(tmp, 'bin'), { recursive: true }); await fs.writeFile(path.join(tmp, 'bin', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 }); };
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url: `/api/agent-plugins${url}`, payload });

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'plugins-route-')));
  home = path.join(tmp, 'home');
  await fs.mkdir(home);
  await fs.writeFile(path.join(tmp, 'sh'), '#!/bin/sh\nexec /bin/sh -c "$3"\n', { mode: 0o755 });
  process.env.SHELL = path.join(tmp, 'sh');
  process.env.PATH = `${path.join(tmp, 'bin')}:/usr/bin:/bin`;
  fetch.mockReset();
  app = Fastify({ maxParamLength: 4096 });
  app.decorate('deps', { agentHomeDir: home } as never);
  app.setErrorHandler((err, _req, reply) => { void reply.code(err instanceof AppError ? err.httpStatus : 500).send(toResponse(err)); });
  await registerAgentPluginsRoutes(app, { runnerFetch: { fetch } as never });
});
afterEach(async () => {
  await app.close();
  process.env.SHELL = before.SHELL; process.env.PATH = before.PATH; PATIENCE.quietMs = before.quietMs;
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('/api/agent-plugins', () => {
  it('lists, adds, switches and removes', async () => {
    const settings = path.join(home, '.pi/agent/settings.json');
    await fake('pi', `[ "$1" = remove ] && { echo '{}' > "${settings}"; exit; }; mkdir -p "${home}/.pi/agent/npm/node_modules/@a/b"; echo '{"packages":["npm:@a/b"]}' > "${settings}"`);
    expect((await call('GET', '/catalog?agent=pi&search=')).json()).toMatchObject({ plugins: [], total: 0 });
    expect((await call('POST', '', { agent: 'pi', ref: '@a/b' })).json()).toEqual({ results: [{ agent: 'pi', ok: true }] });
    const id = encodeURIComponent('pi:npm:@a/b');
    expect((await call('PUT', `/${id}`, { on: false })).json().results[0].ok).toBe(true);
    expect(await fs.readFile(settings, 'utf8')).toContain('"extensions":');
    expect((await call('DELETE', `/${id}`)).json().results[0].ok).toBe(true);
    expect((await call('DELETE', `/${id}`)).statusCode).toBe(404);
  });
  it('answers a bad request without running or repeating anything', async () => {
    await fake('claude', `touch "${tmp}/ran"`);
    const all = await Promise.all([
      call('GET', '/catalog?agent=nope'), call('GET', '/catalog'), call('GET', `/catalog?agent=claude&search=${'x'.repeat(300)}`),
      call('POST', '', { agent: 'claude', ref: '--yes' }), call('POST', '', { agent: 'claude', ref: 'a@m; id' }), call('POST', '', { agent: 'claude' }), call('POST', '', { agent: 'claude', ref: 'a@m', args: ['x'] }), call('POST', '?host=r1', { agent: 'pi', ref: '-x' }),
      call('PUT', '/claude%3Aa%40m', { on: 'yes' }), call('PUT', '/nope%3Aa', { on: true }), call('DELETE', '/a%0Ab'),
    ]);
    expect(all.map((r) => r.statusCode)).toEqual(all.map(() => 400));
    expect(fetch).not.toHaveBeenCalled();
    await expect(fs.access(path.join(tmp, 'ran'))).rejects.toThrow();
  });
  it('hands everything for another machine to it, without `host` and with time to finish', async () => {
    fetch.mockResolvedValue({ results: [] });
    await call('GET', '/catalog?agent=claude&search=a%20b&host=r1');
    await call('POST', '?host=r1', { agent: 'pi', ref: 'npm:x' });
    await call('PUT', '/pi%3Anpm%3A%40a%2Fb?host=r1', { on: true });
    await call('DELETE', '/pi%3Anpm%3Ax?host=r1');
    expect(fetch.mock.calls.map(([host, url, init]) => [host, url, init.method, init.body])).toEqual([
      ['r1', '/api/agent-plugins/catalog?agent=claude&search=a+b', undefined, undefined], ['r1', '/api/agent-plugins', 'POST', { agent: 'pi', ref: 'npm:x' }],
      ['r1', '/api/agent-plugins/pi%3Anpm%3A%40a%2Fb', 'PUT', { on: true }], ['r1', '/api/agent-plugins/pi%3Anpm%3Ax', 'DELETE', undefined]]);
    expect(fetch.mock.calls.slice(1).every(([, , init]) => init.timeoutMs > 180_000)).toBe(true);
    expect(await fs.readdir(home)).toEqual([]);
  });
  it('begins its answer early when the work is slow, and still ends in one JSON', async () => {
    PATIENCE.quietMs = 100;
    await fake('pi', 'sleep 1');
    const base = await app.listen({ port: 0, host: '127.0.0.1' });
    const started = Date.now();
    const res = await globalThis.fetch(`${base}/api/agent-plugins`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'pi', ref: 'x' }) });
    expect(Date.now() - started).toBeLessThan(900);
    expect(res.headers.get('content-type')).toMatch(/json/);
    expect(await res.json()).toEqual({ results: [{ agent: 'pi', ok: true }] });
  });
  it('turns a late failure into a result, and an early one into an error', async () => {
    fetch.mockRejectedValueOnce(new AppError('CLOUD_UNREACHABLE', 'runner r1 is offline'));
    expect((await call('DELETE', '/pi%3Ax?host=r1')).statusCode).toBe(502);
    PATIENCE.quietMs = 20;
    fetch.mockImplementationOnce(() => new Promise((_, no) => { setTimeout(() => no(new AppError('CLOUD_UNREACHABLE', 'runner r1 is offline')), 100); }));
    expect((await call('DELETE', '/pi%3Ax?host=r1')).json()).toEqual({ results: [{ agent: 'pi', ok: false, error: 'runner r1 is offline' }] });
  });
  it('says in words why the catalogue is not there', async () => {
    const res = await call('GET', '/catalog?agent=codex');
    expect([res.statusCode, res.json().error.message]).toEqual([400, "Codex isn't installed on this machine."]);
  });
});
