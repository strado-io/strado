import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTerminalManager, claudeKey } from '../../src/services/terminalManager';
import { appWithRepo, closeApp, tempRepo, type App, type Deps } from '../helpers/app';

let tmp: string;
let repo: string;
let app: App;
let deps: Deps;

beforeEach(async () => {
  ({ tmp, repo } = await tempRepo());
  ({ deps, app } = await appWithRepo({ tmp, repo }, {}, (d) => {
    // A fake interactive program, so tests don't depend on `claude`; it gets the registry's identity env.
    d.terminal = createTerminalManager(() => ({ file: 'cat', args: [] }), undefined, undefined, undefined, d.agents.envFor);
  }));
});
afterEach(() => closeApp(app, tmp));

describe('PUT /api/w/:ws/agents/:agentId/alias', () => {
  it('sets, conflicts, validates, clears', async () => {
    await deps.agents.register({ key: claudeKey(repo, '1'), cwd: repo, scopeId: 'default' });
    await deps.agents.register({ key: claudeKey(repo, '2'), cwd: repo, scopeId: 'default' });
    const set = await app.inject({ method: 'PUT', url: '/api/w/default/agents/claude-1@repo/alias', payload: { alias: 'reviewer' } });
    expect(set.statusCode).toBe(200);
    expect(set.json().agent.alias).toBe('reviewer');
    const dup = await app.inject({ method: 'PUT', url: '/api/w/default/agents/claude-2@repo/alias', payload: { alias: 'Reviewer' } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('CONFLICT');
    const bad = await app.inject({ method: 'PUT', url: '/api/w/default/agents/claude-2@repo/alias', payload: { alias: 'no spaces' } });
    expect(bad.statusCode).toBe(400);
    const clr = await app.inject({ method: 'PUT', url: '/api/w/default/agents/claude-1@repo/alias', payload: { alias: null } });
    expect(clr.json().agent.alias).toBeNull();
  });

  it('404 for an agent in another workspace', async () => {
    await deps.agents.register({ key: claudeKey(repo, '1'), cwd: repo, scopeId: 'other' });
    const r = await app.inject({ method: 'PUT', url: '/api/w/default/agents/claude-1@repo/alias', payload: { alias: 'x' } });
    expect(r.statusCode).toBe(404);
  });

  it('a malformed percent-encoding in the agentId is 404, not 500', async () => {
    // The raw URL segment "%25zz" is valid — Fastify decodes it once itself
    // ("%25" -> "%", "zz" stays literal), landing req.params.agentId = "%zz",
    // a perfectly fine (if not extant) agentId. A handler that then calls
    // decodeURIComponent AGAIN on that already-decoded param throws a raw
    // URIError on "%zz" (not itself valid percent-encoding), which the app's
    // error handler maps to 500 for any non-AppError. The param must be used
    // as Fastify handed it, undecoded a second time.
    const r = await app.inject({ method: 'PUT', url: '/api/w/default/agents/%25zz/alias', payload: { alias: 'x' } });
    expect(r.statusCode).toBe(404);
  });
});
