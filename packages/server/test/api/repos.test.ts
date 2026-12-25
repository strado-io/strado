import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, buildDeps } from '../../src/app';
import { exec } from '../../src/shell';

let tmp: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'api-repos-'));
  const deps = await buildDeps({
    configDir: path.join(tmp, 'config'),
    homeStateDir: path.join(tmp, 'home'),
  });
  app = await buildApp(deps);
});

afterEach(async () => {
  await app.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

const payload = (over: Record<string, unknown> = {}) => ({
  id: 'react-app', name: 'React App', path: tmp, projectSubdir: null, startCommand: 'npm start', defaultPort: 8080, ...over,
});

describe('GET /api/w/default/repos', () => {
  it('returns empty list', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/w/default/repos' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ repos: [] });
  });
});

describe('POST /api/w/default/repos', () => {
  it('adds a repo', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/w/default/repos',
      payload: payload(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe('react-app');
  });

  it("ignores an older client's editor field (retired: the editor is chosen per machine)", async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/w/default/repos',
      payload: payload({ editor: 'vim' }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toHaveProperty('editor');
  });
});

describe('PATCH /api/w/default/repos/:id', () => {
  it('updates fields', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/w/default/repos',
      payload: payload(),
    });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/w/default/repos/react-app',
      payload: { defaultPort: 9000 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().defaultPort).toBe(9000);
  });
});

describe('DELETE /api/w/default/repos/:id', () => {
  it('removes the repo', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/w/default/repos',
      payload: payload(),
    });
    const res = await app.inject({ method: 'DELETE', url: '/api/w/default/repos/react-app' });
    expect(res.statusCode).toBe(204);
  });
});

describe('POST /api/w/default/repos/clone', () => {
  it('cloning a repo that is here already returns it, not another one whose id is its folder name', async () => {
    const dir = path.join(await fs.realpath(tmp), 'work', 'api');
    await fs.mkdir(dir, { recursive: true });
    await exec('git', ['init', '-q', dir]);
    await app.inject({ method: 'POST', url: '/api/w/default/repos', payload: payload({ id: 'api', path: path.join(tmp, 'other', 'api') }) });
    await app.inject({ method: 'POST', url: '/api/w/default/repos', payload: payload({ id: 'work-api', path: dir }) });
    const res = await app.inject({
      method: 'POST', url: '/api/w/default/repos/clone', payload: { url: 'https://git.example.test/work/api.git', dest: dir },
    });
    expect(res.json()).toMatchObject({ repo: { id: 'work-api' }, alreadyRegistered: true, path: dir });
  });
});
