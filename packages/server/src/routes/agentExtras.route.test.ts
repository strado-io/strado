import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors.js';
import { registerAgentExtrasRoutes } from './agentExtras.js';

let home: string;
let app: FastifyInstance;
const fetch = vi.fn();
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'extras-route-')));
  await fs.mkdir(path.join(home, '.claude'));
  await fs.writeFile(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
  fetch.mockReset();
  app = Fastify();
  app.decorate('deps', { agentHomeDir: home } as never);
  app.setErrorHandler((err, _req, reply) => { void reply.status(err instanceof AppError ? err.httpStatus : 500).send({ error: { message: err.message } }); });
  await registerAgentExtrasRoutes(app, { runnerFetch: { fetch, credential: vi.fn() } as never });
});
afterEach(async () => { await app.close(); await fs.rm(home, { recursive: true, force: true }); });

describe('GET /api/agent-extras', () => {
  it("reads this machine's agent home", async () => {
    const res = await app.inject('/api/agent-extras?host=local');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ hooks: [{ command: 'say done', owner: 'you' }], plugins: [], problems: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks the named machine, without passing `host` on', async () => {
    fetch.mockResolvedValue({ hooks: [], plugins: [], problems: ['theirs'] });
    const res = await app.inject(`/api/agent-extras?host=r1&worktree=${encodeURIComponent('/a b')}`);
    expect(fetch).toHaveBeenCalledWith('r1', '/api/agent-extras?worktree=%2Fa%20b');
    expect(res.json().problems).toEqual(['theirs']);
  });

  it('refuses a worktree that is not a full path', async () => {
    expect((await app.inject('/api/agent-extras?worktree=../x')).statusCode).toBe(400);
  });
});
