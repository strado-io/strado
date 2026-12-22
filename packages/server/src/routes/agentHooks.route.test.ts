import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors.js';
import { listExtras } from '../services/extras/index.js';
import { registerAgentHooksRoutes } from './agentHooks.js';

vi.mock('../services/opencodeLaunch.js', () => ({ probeOpencodeStandalone: async () => true }));

let home: string;
let app: FastifyInstance;
const fetch = vi.fn();
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hooks-route-')));
  fetch.mockReset();
  app = Fastify();
  app.decorate('deps', { agentHomeDir: home } as never);
  app.setErrorHandler((err, _req, reply) => { void reply.status(err instanceof AppError ? err.httpStatus : 500).send({ error: { message: err.message } }); });
  await registerAgentHooksRoutes(app, { runnerFetch: { fetch, credential: vi.fn() } as never });
});
afterEach(async () => { await app.close(); await fs.rm(home, { recursive: true, force: true }); });

const post = (payload: object, query = '') => app.inject({ method: 'POST', url: `/api/agent-hooks${query}`, payload });
const NEW = { moment: 'finish', agents: ['claude', 'opencode'], command: 'say done' };

describe('/api/agent-hooks', () => {
  it('adds, changes and removes on this machine', async () => {
    const res = await post(NEW, '?host=local');
    expect(res.json().results.map((r: { agent: string; ok: boolean }) => [r.agent, r.ok])).toEqual([['claude', true], ['opencode', true]]);
    const { id } = (await listExtras({ home })).hooks[0]!;
    expect((await app.inject({ method: 'PUT', url: `/api/agent-hooks/${id}`, payload: { command: 'say bye' } })).json()).toEqual({ results: [{ agent: 'claude', ok: true }] });
    expect((await app.inject({ method: 'DELETE', url: `/api/agent-hooks/${id}` })).statusCode).toBe(404);
    const now = (await listExtras({ home })).hooks.find((h) => h.agent === 'claude')!;
    expect(now.command).toBe('say bye');
    expect((await app.inject({ method: 'DELETE', url: `/api/agent-hooks/${now.id}` })).json()).toEqual({ results: [{ agent: 'claude', ok: true }] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks the named machine instead, without passing `host` on', async () => {
    fetch.mockResolvedValue({ results: [] });
    await post(NEW, '?host=r1');
    await app.inject({ method: 'PUT', url: '/api/agent-hooks/abc?host=r1', payload: { command: 'x', tools: 'edit' } });
    await app.inject({ method: 'DELETE', url: '/api/agent-hooks/abc?host=r1' });
    expect(fetch.mock.calls).toEqual([
      ['r1', '/api/agent-hooks', { method: 'POST', body: NEW }],
      ['r1', '/api/agent-hooks/abc', { method: 'PUT', body: { command: 'x', tools: 'edit' } }],
      ['r1', '/api/agent-hooks/abc', { method: 'DELETE' }],
    ]);
    expect((await listExtras({ home })).hooks).toEqual([]);
  });

  it('says what is wrong without quoting what was sent', async () => {
    const said = async (body: object) => { const res = await post(body); expect(res.statusCode).toBe(400); return res.json().error.message as string; };
    expect(await said({ ...NEW, agents: [] })).toBe('Pick at least one agent.');
    expect(await said({ ...NEW, command: 'x'.repeat(4001) })).toContain('too long');
    expect(await said({ ...NEW, moment: 'hunter2' })).not.toContain('hunter2');
    expect(await said({ ...NEW, copy: 'abc' })).toContain('can’t be saved');
  });
});
