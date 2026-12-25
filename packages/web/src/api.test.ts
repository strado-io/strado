import { describe, expect, it, vi, beforeEach } from 'vitest';
import { api } from './api';

describe('api client', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/workspaces' && (!init || init.method === 'GET' || !init.method)) {
          return new Response(JSON.stringify({ activeWorkspaceId: null, workspaces: [] }), { status: 200 });
        }
        if (url === '/api/w/default/repos' && (!init || init.method === 'GET' || !init.method)) {
          return new Response(JSON.stringify({ repos: [] }), { status: 200 });
        }
        if (url === '/api/w/default/worktrees' && (!init || init.method === 'GET' || !init.method)) {
          return new Response(JSON.stringify({ worktrees: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ error: { code: 'VALIDATION', message: 'bad' } }),
          { status: 400 },
        );
      }),
    );
  });

  it('lists workspaces', async () => {
    const result = await api.workspaces.list();
    expect(result.activeWorkspaceId).toBeNull();
  });

  it('lists repos for a workspace', async () => {
    const result = await api.repos.list('default');
    expect(result).toEqual([]);
  });

  it('throws typed error on non-2xx', async () => {
    await expect(api.repos.add('default', {} as never)).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('forwards ticketProvider when creating a remote worktree', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/w/default/remote-worktrees' && init?.method === 'POST') {
        return new Response(JSON.stringify({ jobId: 'job-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 'VALIDATION', message: 'bad' } }), { status: 400 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await api.runners.createRemote('default', {
      runnerId: 'box-1',
      repoId: 'r',
      ticketId: 'ENG-9',
      ticketProvider: 'linear',
      title: 'Ship linear',
      sourceBranch: 'main',
    });

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ ticketProvider: 'linear' });
  });
});

describe('api.agentConfig', () => {
  function stubOk(body: unknown = { ok: true }) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  const c = api.agentConfig;
  const body = { surfaceId: 'mcp.foo', scope: 'global' as const, value: true };
  it.each<[string, () => Promise<unknown>, string]>([
    ['agents: bare', () => c.agents(), 'agents'],
    ['agents: "local" is this machine, never sent', () => c.agents('local'), 'agents'],
    ['agents: a runner', () => c.agents('r1'), 'agents?host=r1'],
    ['agents: a host with a slash', () => c.agents('r/1'), 'agents?host=r%2F1'],
    ['read: scope alone', () => c.read('claude', { scope: 'global' }), 'claude?scope=global'],
    ['read: worktree and host, in order', () => c.read('claude', { scope: 'project', worktree: '/wt/a', host: 'r1' }), 'claude?scope=project&worktree=%2Fwt%2Fa&host=r1'],
    ['read: "local" with a worktree', () => c.read('claude', { scope: 'project', worktree: '/wt/a', host: 'local' }), 'claude?scope=project&worktree=%2Fwt%2Fa'],
    ['read: a space is %20, not +', () => c.read('claude', { scope: 'project', worktree: '/Users/x/my repo' }), 'claude?scope=project&worktree=%2FUsers%2Fx%2Fmy%20repo'],
    ['read: an agent id with a space', () => c.read('my agent', { scope: 'global' }), 'my%20agent?scope=global'],
    ['patch: "local"', () => c.patch('claude', body, 'local'), 'claude'],
    ['patch: a runner', () => c.patch('claude', body, 'r1'), 'claude?host=r1'],
    ['raw: file alone', () => c.raw('claude', 'CLAUDE.md'), 'claude/raw?file=CLAUDE.md'],
    ['raw: worktree and host', () => c.raw('claude', 'CLAUDE.md', { worktree: '/wt/a', host: 'r1' }), 'claude/raw?file=CLAUDE.md&worktree=%2Fwt%2Fa&host=r1'],
    ['raw: "local"', () => c.raw('claude', 'CLAUDE.md', { worktree: '/wt/a', host: 'local' }), 'claude/raw?file=CLAUDE.md&worktree=%2Fwt%2Fa'],
    ['raw: a path with a slash and a space', () => c.raw('claude', 'a/b c.json'), 'claude/raw?file=a%2Fb%20c.json'],
    ['saveRaw: "local"', () => c.saveRaw('claude', 'CLAUDE.md', 't', { host: 'local' }), 'claude/raw'],
    ['saveRaw: a runner', () => c.saveRaw('claude', 'CLAUDE.md', 't', { host: 'r1' }), 'claude/raw?host=r1'],
    ['saveRaw: the worktree, or a project file is refused', () => c.saveRaw('claude', '/w/a b/.mcp.json', '{}', { worktree: '/w/a b' }), 'claude/raw?worktree=%2Fw%2Fa%20b'],
  ])('%s', async (_name, call, url) => {
    const fetchMock = stubOk();
    await call();
    expect(fetchMock.mock.calls[0]![0]).toBe(`/api/agent-config/${url}`);
  });

  it('patch PATCHes its body', async () => {
    const fetchMock = stubOk();
    await c.patch('claude', body);
    expect(fetchMock).toHaveBeenCalledWith('/api/agent-config/claude', {
      method: 'PATCH',
      signal: expect.any(AbortSignal),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  it('saveRaw PUTs the file and its text', async () => {
    const fetchMock = stubOk();
    await c.saveRaw('claude', 'CLAUDE.md', 'new text');
    expect(fetchMock).toHaveBeenCalledWith('/api/agent-config/claude/raw', {
      method: 'PUT',
      signal: expect.any(AbortSignal),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ file: 'CLAUDE.md', text: 'new text' }),
    });
  });
});

describe('api client request timeout', () => {
  it('aborts a hung request and throws a TIMEOUT error', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      }));
      vi.stubGlobal('fetch', fetchMock);

      const pending = api.repos.list('default');
      const assertion = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, () => Promise<unknown>]>([
    ['repo clone', () => api.repos.clone('default', 'git@host:g/p.git')],
    ['push', () => api.worktrees.git.push('default', '/w', 'origin')],
    ['pull', () => api.worktrees.git.pull('default', '/w', 'origin/main')],
    ['commit', () => api.worktrees.git.commit('default', '/w', 'msg')],
  ])('leaves a long-running %s without a timeout', async (_name, call) => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      }));
      vi.stubGlobal('fetch', fetchMock);

      void call().then(() => { settled = true; }, () => { settled = true; });
      await vi.advanceTimersByTimeAsync(120_000);

      expect(settled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('api.intercom: Mission Control', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }));
  });

  it('interrupt posts to the agent route', async () => {
    await expect(api.intercom.interrupt('w1', 'claude-1@app')).resolves.toEqual({ ok: true });
    expect(calls[0]!.url).toBe('/api/w/w1/intercom/agents/claude-1%40app/interrupt');
    expect(calls[0]!.init).toMatchObject({ method: 'POST' });
  });
});
