import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, buildDeps } from '../../src/app.js';
import { calls, mockCloud, TOKEN, writeLicense } from '../helpers/cloud';

// The org routes' whole job is to keep the account token server-side, so the
// tests assert on what reaches the cloud rather than on the responses alone.
let app: Awaited<ReturnType<typeof buildApp>>;
let tmp: string;

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'api-org-'));
  process.env.STRADO_HOME = path.join(tmp, 'strado-home');
  process.env.STRADO_LICENSE_API = 'https://api.test';
  const deps = await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'home') });
  app = await buildApp(deps);
});

afterEach(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.STRADO_HOME;
  delete process.env.STRADO_LICENSE_API;
  vi.unstubAllGlobals();
});

const view = { active: 'org-1', orgs: [{ id: 'org-1', name: 'Acme' }], members: [], invitations: { outgoing: [], incoming: [] } };

describe('GET /api/org', () => {
  it('forwards the license token and returns the cloud body unchanged', async () => {
    writeLicense();
    mockCloud(() => ({ status: 200, json: view }));
    const res = await app.inject({ method: 'GET', url: '/api/org' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(view);
    expect(calls[0]!.url).toBe(`https://api.test/v1/org?token=${TOKEN}`);
  });

  it('gives a clean 400 when the machine has no account, without calling the cloud', async () => {
    mockCloud(() => ({ status: 200, json: view }));
    const res = await app.inject({ method: 'GET', url: '/api/org' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/sign in/i);
    expect(calls).toHaveLength(0);
  });
});

describe('org writes', () => {
  const email = 'a@b.com';
  it.each([
    ['switch', { orgId: 'org-2' }, 'org/switch', { orgId: 'org-2' }],
    ['rename', { name: 'New Name' }, 'org/rename', { name: 'New Name' }],
    ['invitations', { email }, 'org/invitations', { email }],
    ['invitations/cancel', { email }, 'org/invitations/cancel', { email }],
    ['invitations/inv-1/accept', undefined, 'org/invitations/accept', { invitationId: 'inv-1' }],
    ['invitations/inv-1/decline', undefined, 'org/invitations/decline', { invitationId: 'inv-1' }],
    ['members/remove', { email }, 'org/members/remove', { email }],
    ['leave', undefined, 'org/leave', {}],
  ])('%s is forwarded with the stored token', async (route, payload, cloudPath, body) => {
    writeLicense();
    mockCloud(() => ({ status: 200, json: view }));
    const res = await app.inject({ method: 'POST', url: `/api/org/${route}`, payload });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(view);
    expect(calls).toEqual([{ url: `https://api.test/v1/${cloudPath}`, body: { token: TOKEN, ...body } }]);
  });
});

describe('POST /api/org/invitations', () => {
  // The cloud answers { ok, emailed } so the UI can tell the owner whether
  // mail actually went out — this route is a thin proxy and must not narrow
  // that shape away, in either direction.
  it.each([true, false])('passes emailed:%s through unmodified', async (emailed) => {
    writeLicense();
    mockCloud(() => ({ status: 200, json: { ok: true, emailed } }));
    const res = await app.inject({ method: 'POST', url: '/api/org/invitations', payload: { email: 'a@b.com' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, emailed });
  });

  it('surfaces a cloud 429 reason rather than flattening it', async () => {
    writeLicense();
    mockCloud(() => ({ status: 429, json: { error: 'cannot invite', reason: 'cap' } }));
    const res = await app.inject({ method: 'POST', url: '/api/org/invitations', payload: { email: 'a@b.com' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('cap');
  });
});

describe('POST /api/org/leave', () => {
  it('reports an unreachable cloud as a retryable upstream failure, not user error', async () => {
    writeLicense();
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNREFUSED');
    });
    const res = await app.inject({ method: 'POST', url: '/api/org/leave' });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('CLOUD_UNREACHABLE');
  });

  it('passes the orphans_runners body through as structured details, not truncated text', async () => {
    writeLicense();
    const runners = Array.from({ length: 12 }, (_, i) => `runner-with-a-long-descriptive-name-${i}`);
    mockCloud(() => ({ status: 409, json: { error: 'orphans_runners', runners } }));
    const res = await app.inject({ method: 'POST', url: '/api/org/leave' });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.details).toEqual({ error: 'orphans_runners', runners });
    expect(body.error.details.runners).toHaveLength(12);
  });

  it('passes the last_owner body through as structured details', async () => {
    writeLicense();
    mockCloud(() => ({ status: 409, json: { error: 'last_owner', members: 3 } }));
    const res = await app.inject({ method: 'POST', url: '/api/org/leave' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual({ error: 'last_owner', members: 3 });
  });
});
