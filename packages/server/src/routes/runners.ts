// Self-hosted runner management, proxied through the local server.
//
// The renderer must never hold the account's device token: it lives in
// ~/.strado/license.json, which only the server reads. So the UI calls these
// routes and the server talks to strado-api on its behalf (same arrangement as
// the update check).
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { createCloudApi } from '../services/cloudApi.js';
import { createRunnerFetch, runnerErrorMessage, type RunnerFetch } from '../services/runnerFetch.js';
import { createForwardManager } from '../services/forwardManager.js';
import { backfillCloneUrls } from '../services/repoBackfill.js';
import { resolveSshAlias } from '../services/gitProviders.js';
import { cloneCredentialForRepo, sandboxEnvForRepo } from '../services/modelCredential.js';
import { stepReporter } from '../services/jobSteps.js';
import { followRemoteJob, type RemoteJobEvent } from '../services/remoteJobs.js';
import { matchRepo, portableCloneUrl, repoIdentity } from '../services/repoIdentity.js';
import { TAB_MODES, type LiveSession } from '../services/terminalManager.js';
import { syncAgentLogins, waitAtMost } from '../services/agentLogins/sync.js';

export type RunnerRow = {
  runnerId: string;
  name: string;
  online: boolean;
  lastOnlineAt: string | null;
  createdAt: string;
  runnerVersion: string | null;
};

const TIMEOUT_MS = 10_000;
/** How long worktree create waits for the agent-login sync before going on without it. */
const LOGIN_SYNC_WAIT_MS = 15_000;

/** Step ids a runner's own worktree job may emit that map 1:1 onto our plan. */
const REMOTE_STEP_IDS = new Set(['worktree', 'link', 'finalize', 'sandbox-detect', 'sandbox-build']);

/**
 * Re-emit a runner job's progress into a local step reporter.
 *
 * Detail annotates the current line (build output, clone progress); a known
 * step id advances it, once; anything else becomes detail under the current
 * step rather than being dropped (an older runner sends no step ids at all).
 */
function forwardRemoteSteps(step: ReturnType<typeof stepReporter>, initial: string) {
  let current = initial;
  return (evt: RemoteJobEvent) => {
    if (evt.type !== 'progress') return;
    if (evt.detail) step.detail(evt.detail);
    else if (evt.step && REMOTE_STEP_IDS.has(evt.step)) {
      if (evt.step !== current) {
        current = evt.step;
        step(evt.step);
      }
    } else if (evt.message) step.detail(evt.message);
  };
}

export function pickSessionFields(w: {
  hasClaudeSession?: boolean; claudeStatus?: 'idle' | 'working' | 'waiting';
  claudeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; claudeSessions?: string[];
  hasCodexSession?: boolean; codexStatus?: 'idle' | 'working' | 'waiting';
  codexStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; codexSessions?: string[];
  hasOpencodeSession?: boolean; opencodeStatus?: 'idle' | 'working' | 'waiting';
  opencodeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; opencodeSessions?: string[];
  hasPiSession?: boolean; piStatus?: 'idle' | 'working' | 'waiting';
  piStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; piSessions?: string[];
  hasAntigravitySession?: boolean; antigravityStatus?: 'idle' | 'working' | 'waiting';
  antigravityStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; antigravitySessions?: string[];
  hasShellSession?: boolean; shellSessions?: string[];
}) {
  return {
    hasClaudeSession: w.hasClaudeSession, claudeStatus: w.claudeStatus,
    claudeStatusById: w.claudeStatusById, claudeSessions: w.claudeSessions,
    hasCodexSession: w.hasCodexSession, codexStatus: w.codexStatus,
    codexStatusById: w.codexStatusById, codexSessions: w.codexSessions,
    hasOpencodeSession: w.hasOpencodeSession, opencodeStatus: w.opencodeStatus,
    opencodeStatusById: w.opencodeStatusById, opencodeSessions: w.opencodeSessions,
    hasPiSession: w.hasPiSession, piStatus: w.piStatus,
    piStatusById: w.piStatusById, piSessions: w.piSessions,
    // Absent on a runner older than Antigravity tabs: the window won't open one there.
    hasAntigravitySession: w.hasAntigravitySession, antigravityStatus: w.antigravityStatus,
    antigravityStatusById: w.antigravityStatusById, antigravitySessions: w.antigravitySessions,
    hasShellSession: w.hasShellSession, shellSessions: w.shellSessions,
  };
}

/**
 * Build the runner API path for a session, e.g. for killing it.
 *
 * The default session (no id, or id '1') is addressed without a query
 * string — that's how the runner's own session routes distinguish "the one
 * session" from a specific one among several.
 */
export function runnerSessionPath(o: {
  remoteWsId: string; path: string; mode: LiveSession['mode']; id?: string;
}): string {
  const base = `/api/w/${encodeURIComponent(o.remoteWsId)}/worktrees/${encodeURIComponent(o.path)}/sessions/${o.mode}`;
  return o.id && o.id !== '1' ? `${base}?id=${encodeURIComponent(o.id)}` : base;
}

// Re-exported for compatibility: this used to live here, now in the shared
// runnerFetch service alongside the function that calls it.
export { runnerErrorMessage };

export async function registerRunnerRoutes(app: FastifyInstance): Promise<RunnerFetch> {
  const apiUrl = (process.env.STRADO_LICENSE_API ?? 'https://api.strado.io').replace(/\/$/, '');
  const { token, cloud } = createCloudApi();

  app.get('/api/runners', async () => {
    const t = await token();
    return cloud<{ runners: RunnerRow[] }>(`/v1/runners?token=${encodeURIComponent(t)}`);
  });

  app.post('/api/runners/pair-code', async () => {
    const t = await token();
    const minted = await cloud<{ code: string; expiresAt: string }>('/v1/runners/pair-code', {
      method: 'POST',
      body: { token: t },
    });
    // Hand the UI the exact commands to run on the box, so the panel never
    // hardcodes (and drifts from) the installer URL.
    return {
      ...minted,
      installCommand: `curl -fsSL ${apiUrl}/install-runner.sh | sh`,
      pairCommand: `strado-runner pair --code ${minted.code}`,
    };
  });

  const RunnerParams = z.object({ id: z.string().min(1).max(64) });

  app.post('/api/runners/:id/attach', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const t = await token();
    // Attach codes are single-use: mint a fresh one per open.
    return cloud<{ code: string; expiresAt: string; url: string }>('/v1/runners/attach-code', {
      method: 'POST',
      body: { token: t, runnerId: id },
    });
  });

  // Credential for the renderer's DIRECT socket to the relay. Terminal bytes
  // must not hairpin through this server — it is the same process that
  // enumerates every worktree, and re-streaming agent output through it is how
  // the boot stall happened. So the renderer connects straight to the relay and
  // this route is the only part the server plays.
  app.post('/api/runners/:id/socket-ticket', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const t = await token();
    return cloud<{ ticket: string; expiresAt: string; wsBase: string; httpBase: string }>(
      '/v1/runners/socket-ticket',
      { method: 'POST', body: { token: t, runnerId: id } },
    );
  });

  const runner = createRunnerFetch({ cloud, token, timeoutMs: TIMEOUT_MS });

  // ── Port forwarding ─────────────────────────────────────────────
  //
  // The listeners live in child processes, so this only tracks them; asset
  // traffic never enters the process that enumerates every worktree.
  const forwards = createForwardManager({
    // Resolved at spawn time, not now: routes register before listen(), so the
    // real port isn't known yet.
    serverOrigin: () => {
      const addr = app.server.address();
      const port = addr && typeof addr === 'object' ? addr.port : Number(process.env.PORT ?? 7777);
      return `http://127.0.0.1:${port}`;
    },
    log: (line) => app.deps.debugLog.log('forward', line),
  });
  app.addHook('onClose', async () => {
    await forwards.closeAll();
  });

  const PortBody = z.object({ remotePort: z.number().int().positive().max(65535) });

  app.get('/api/runners/forwards', async () => ({ forwards: forwards.list() }));

  app.post('/api/runners/:id/forwards', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const { remotePort } = PortBody.parse(req.body);
    try {
      return await forwards.open(id, remotePort);
    } catch (err) {
      // The child's own diagnosis is the useful one ("port N is not forwardable
      // on this runner", "cannot reach the local server for a ticket").
      throw new AppError('CLOUD_UNREACHABLE', `could not forward ${id}:${remotePort} — ${(err as Error).message}`);
    }
  });

  app.delete('/api/runners/:id/forwards/:remotePort', async (req, reply) => {
    const { id, remotePort } = z
      .object({ id: z.string().min(1), remotePort: z.coerce.number().int().positive().max(65535) })
      .parse(req.params);
    await forwards.close(id, remotePort);
    return reply.code(204).send();
  });

  // Room for an encoded worktree path plus a file path (the Files tab).
  const RpcQuery = z.object({ path: z.string().min(1).max(4096) });
  // The generic proxy never reaches a runner's sandbox-credential routes: they
  // take secrets only from the sealed sync below. Checked on the normalized
  // path, so `..`, `%2e%2e` and case games land on the same answer. An encoded
  // slash is honest (a worktree path rides in one segment: worktrees/:encodedPath),
  // but the far side might decode it, so the path is judged twice: as sent, and
  // fully decoded. An encoded backslash has no honest use and is refused outright.
  const assertRpcPath = (path: string) => {
    const forbid = () => new AppError('FORBIDDEN', 'not available through rpc');
    if (/%5c/i.test(path)) throw forbid();
    const base = 'http://runner.invalid';
    let raw: string;
    let decoded: string;
    try {
      raw = new URL(path, base).pathname;
      decoded = raw;
      for (let i = 0; i < 4 && /%[0-9a-f]{2}/i.test(decoded); i++) decoded = decodeURIComponent(decoded);
      // Still encoded after four rounds, or a decoded backslash: no honest use.
      if (/%[0-9a-f]{2}/i.test(decoded) || decoded.includes('\\')) throw forbid();
      // A decoded '?' or '#' must not cut the path short when it is re-read.
      decoded = new URL(decoded.replace(/[?#]/g, encodeURIComponent), base).pathname;
    } catch {
      throw forbid();
    }
    for (const p of [raw.toLowerCase(), decoded.toLowerCase()]) {
      if (p === '/api/sandbox' || p.startsWith('/api/sandbox/')) throw forbid();
      // A runner's files are read-only from here: the Files tab's write and
      // create are for a window on that machine only (their own assertLocalHub
      // refuses a relay too).
      if (/\/files\/(write|create)\/?$/.test(p)) throw forbid();
    }
  };

  app.get('/api/runners/:id/rpc', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const { path } = RpcQuery.parse(req.query);
    assertRpcPath(path);
    return runner.fetch<unknown>(id, path);
  });

  app.post('/api/runners/:id/rpc', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const { path } = RpcQuery.parse(req.query);
    assertRpcPath(path);
    // Longer than a read: this carries repo clones and worktree creation, which
    // do real work on the far side.
    return runner.fetch<unknown>(id, path, { method: 'POST', body: req.body, timeoutMs: 60_000 });
  });

  // Agent logins are sent by a host's Connect (routes/connections.ts), the only
  // place a runner's key is pinned or re-pinned, and by the auto-sync below.

  /**
   * Remote worktrees for every linked runner, matched to LOCAL repos.
   *
   * Deliberately its own endpoint rather than folded into
   * `/api/w/:ws/worktrees`: that route is on the boot path and already sat
   * behind an event-loop stall once. Network fan-out belongs somewhere the
   * sidebar can render late and degrade on its own.
   */
  app.get('/api/w/:ws/remote-worktrees', async (req) => {
    const { ws } = z.object({ ws: z.string().min(1) }).parse(req.params);
    const stores = await app.deps.registry.get(ws);
    const localRepos = await backfillCloneUrls(stores.repos, await stores.repos.list());
    const locals = localRepos.map((r) => ({ repo: r.id, cloneUrl: r.cloneUrl ?? null }));

    // Repos of every OTHER workspace. A runner worktree whose repo lives in
    // one of them is omitted from THIS response entirely — it renders nested
    // under that repo in its own space, and the same rows appearing both
    // there and here (in a bottom bucket) read as a glitch.
    const elsewhere: { repo: string; cloneUrl: string | null }[] = [];
    for (const other of (await app.deps.workspaces.list()).filter((w) => w.id !== ws)) {
      try {
        const os = await app.deps.registry.get(other.id);
        const repos = await backfillCloneUrls(os.repos, await os.repos.list());
        elsewhere.push(...repos.map((r) => ({ repo: r.id, cloneUrl: r.cloneUrl ?? null })));
      } catch {
        // A workspace whose store won't open must not blank out runner rows.
      }
    }

    let list: { runners: RunnerRow[] };
    try {
      const t = await token();
      list = await cloud<{ runners: RunnerRow[] }>(`/v1/runners?token=${encodeURIComponent(t)}`);
    } catch {
      // No account, or the cloud is unreachable: there are simply no remote
      // worktrees to show. Not an error the sidebar should shout about.
      return { runners: [], worktrees: [] };
    }

    const runners = await Promise.all(
      list.runners.map(async (r) => {
        if (!r.online) {
          return { runner: { runnerId: r.runnerId, name: r.name, online: false, error: null }, worktrees: [] };
        }
        try {
          const spaces = await runner.fetch<{ activeWorkspaceId: string | null; workspaces: { id: string }[] }>(
            r.runnerId,
            '/api/workspaces',
          );
          const remoteWsId = spaces.activeWorkspaceId ?? spaces.workspaces[0]?.id;
          if (!remoteWsId) {
            return { runner: { runnerId: r.runnerId, name: r.name, online: true, error: null }, worktrees: [] };
          }
          const [repos, worktrees, caps] = await Promise.all([
            runner.fetch<{ repos: { id: string; path: string; cloneUrl?: string | null }[] }>(
              r.runnerId,
              `/api/w/${encodeURIComponent(remoteWsId)}/repos`,
            ),
            runner.fetch<{ worktrees: Array<{
              path: string; repoId: string | null; branch: string | null; head: string;
              meta?: { sandbox?: { slug: string } | null } | null;
              hasClaudeSession?: boolean; claudeStatus?: 'idle' | 'working' | 'waiting';
              claudeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; claudeSessions?: string[];
              hasCodexSession?: boolean; codexStatus?: 'idle' | 'working' | 'waiting';
              codexStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; codexSessions?: string[];
              hasOpencodeSession?: boolean; opencodeStatus?: 'idle' | 'working' | 'waiting';
              opencodeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; opencodeSessions?: string[];
              hasPiSession?: boolean; piStatus?: 'idle' | 'working' | 'waiting';
              piStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; piSessions?: string[];
              hasAntigravitySession?: boolean; antigravityStatus?: 'idle' | 'working' | 'waiting';
              antigravityStatusById?: Record<string, 'idle' | 'working' | 'waiting'>; antigravitySessions?: string[];
              hasShellSession?: boolean; shellSessions?: string[];
            }> }>(
              r.runnerId,
              `/api/w/${encodeURIComponent(remoteWsId)}/worktrees`,
            ),
            // Whether this runner sandboxes at all decides what a worktree
            // WITHOUT a container means: fine (unsandboxed box) or fallen
            // back after a failed build (sandboxing box). Older runners have
            // no such route; treat them as not sandboxing.
            runner
              .fetch<{ sandbox?: { runtime: string } | false }>(r.runnerId, '/api/capabilities')
              .catch(() => ({ sandbox: false as const })),
          ]);
          const runnerSandboxes = !!caps.sandbox;
          const byId = new Map(repos.repos.map((x) => [x.id, x]));
          // The relay origin rides along so the UI never has to mint a ticket
          // just to learn where to connect.
          const { httpBase } = await runner.credential(r.runnerId);
          const wsBase = httpBase.replace(/^https:/, 'wss:');
          return {
            runner: { runnerId: r.runnerId, name: r.name, online: true, error: null },
            worktrees: worktrees.worktrees.flatMap((w) => {
              const remoteRepo = w.repoId ? byId.get(w.repoId) : undefined;
              // A runner's repository checkout is provisioning infrastructure,
              // not a user-created worktree. Older runners still report it;
              // filter it here so upgrading the desktop removes the duplicate
              // `main` row even before that runner is upgraded.
              if (remoteRepo && remoteRepo.path === w.path) return [];
              // null = we can't tell which local repo this belongs to, so the
              // UI groups it under a repo folder built from the remote name.
              const localRepoId = matchRepo(remoteRepo?.cloneUrl, locals);
              if (!localRepoId && matchRepo(remoteRepo?.cloneUrl, elsewhere)) return [];
              return [{
                runnerId: r.runnerId,
                runnerName: r.name,
                wsBase,
                remoteWsId,
                path: w.path,
                name: w.path.split('/').filter(Boolean).pop() ?? w.path,
                branch: w.branch,
                head: w.head,
                remoteRepoId: w.repoId,
                isRepoRoot: false,
                cloneUrl: remoteRepo?.cloneUrl ?? null,
                localRepoId,
                remoteRepoName:
                  repoIdentity(remoteRepo?.cloneUrl)?.pathKey.split('/').pop() ??
                  remoteRepo?.path.split('/').filter(Boolean).pop() ??
                  null,
                // 'fallback' is the row the UI must flag: the runner sandboxes,
                // this worktree has no container, so agents run on the host.
                sandbox: w.meta?.sandbox ? 'on' : runnerSandboxes ? 'fallback' : 'off',
                ...pickSessionFields(w),
              }];
            }),
          };
        } catch (err) {
          // One unreachable runner must not blank out the others.
          return {
            runner: { runnerId: r.runnerId, name: r.name, online: true, error: (err as Error).message },
            worktrees: [],
          };
        }
      }),
    );

    return {
      runners: runners.map((r) => r.runner),
      worktrees: runners.flatMap((r) => r.worktrees),
    };
  });

  const RemoteDelete = z.object({
    runnerId: z.string().min(1).max(64),
    remoteWsId: z.string().min(1),
    path: z.string().min(1),
    force: z.boolean().optional(),
    deleteBranch: z.boolean().optional(),
  });

  /**
   * Remove a worktree that lives on a runner.
   *
   * A job for the same reason creation is one: it removes files on another
   * machine and the interesting failures (runner offline, uncommitted changes)
   * deserve to land on a named step rather than vanish.
   */
  app.post('/api/w/:ws/remote-worktrees/delete', async (req) => {
    z.object({ ws: z.string().min(1) }).parse(req.params);
    const body = RemoteDelete.parse(req.body);

    const job = app.deps.jobs.start('remote-worktree.delete', async (ctx) => {
      const step = stepReporter(ctx, [
        { id: 'stop', label: 'Stopping processes' },
        { id: 'unlink', label: 'Unlinking node_modules' },
        { id: 'remove', label: `Removing worktree on ${body.runnerId}` },
      ]);
      step('stop');
      const q = new URLSearchParams();
      if (body.force) q.set('force', '1');
      if (body.deleteBranch) q.set('deleteBranch', '1');
      const qs = q.toString();
      const { jobId } = await runner.fetch<{ jobId: string }>(
        body.runnerId,
        `/api/w/${encodeURIComponent(body.remoteWsId)}/worktrees/${encodeURIComponent(body.path)}${qs ? `?${qs}` : ''}`,
        { method: 'DELETE' },
      );
      const { httpBase, ticket } = await runner.credential(body.runnerId);
      await followRemoteJob(
        `${httpBase}/events/jobs/${encodeURIComponent(jobId)}?ticket=${ticket}`,
        (evt) => {
          if (evt.type === 'progress') {
            if (evt.step && ['stop', 'unlink', 'remove'].includes(evt.step)) step(evt.step);
            else if (evt.message) step.detail(evt.message);
          } else if (evt.type === 'error' && evt.step && ['stop', 'unlink', 'remove'].includes(evt.step)) {
            step(evt.step);
          }
        },
      );
      return { runnerId: body.runnerId, path: body.path };
    });

    return { jobId: job.id };
  });

  const RemoteKill = z.object({
    runnerId: z.string().min(1).max(64),
    remoteWsId: z.string().min(1),
    path: z.string().min(1),
    mode: z.enum(TAB_MODES),
    id: z.string().min(1).optional(),
  });

  // Kill a session that lives on a runner. Synchronous, not a job: terminating a
  // session is fast, and the caller (the session rail) wants an immediate result.
  app.post('/api/w/:ws/remote-worktrees/kill-session', async (req) => {
    z.object({ ws: z.string().min(1) }).parse(req.params);
    const body = RemoteKill.parse(req.body);
    await runner.fetch<unknown>(body.runnerId, runnerSessionPath(body), { method: 'DELETE' });
    return { ok: true };
  });

  const RemoteCreate = z.object({
    runnerId: z.string().min(1).max(64),
    /** LOCAL repo id — the runner's own id for the same repo is resolved here. */
    repoId: z.string().min(1),
    // Tickets are optional in the creation UI; a title-only worktree is valid
    // locally and must remain valid when the selected machine is a runner.
    ticketId: z.string(),
    ticketProvider: z.enum(['jira', 'linear']).optional(),
    title: z.string().min(1),
    // Branch names cross machines; paths don't, so there is deliberately no
    // sourceWorktree here — the runner branches off its own clone.
    sourceBranch: z.string().min(1),
    port: z.number().int().positive().optional(),
    env: z.record(z.string()).optional(),
  });

  /**
   * Create a worktree ON a runner: provision the repo there if needed, then
   * enqueue the same job the local server would run.
   *
   * Orchestrated server-side on purpose. It is three remote calls with a real
   * partial-failure story (repo cloned but worktree failed), and one owner for
   * that is better than a client sequencing it and guessing what state the far
   * machine ended up in.
   */
  app.post('/api/w/:ws/remote-worktrees', async (req) => {
    const { ws } = z.object({ ws: z.string().min(1) }).parse(req.params);
    const body = RemoteCreate.parse(req.body);
    const stores = await app.deps.registry.get(ws);
    const localRepo = (await backfillCloneUrls(
      stores.repos,
      await stores.repos.list(),
      { recheckNull: true },
    )).find((r) => r.id === body.repoId);
    if (!localRepo) throw new AppError('VALIDATION', `no repo ${body.repoId} in this workspace`);
    if (!localRepo.cloneUrl) {
      // The whole mechanism rests on the runner cloning the repo itself. Without
      // a clone URL there is nothing to hand it, and no cloud may ship it the
      // local files.
      throw new AppError(
        'VALIDATION',
        `${localRepo.name ?? localRepo.id} has no git remote, so a runner has no way to get it. Add an origin remote and re-add the repo.`,
      );
    }
    const repoLabel = localRepo.name ?? localRepo.id;

    // A JOB, not a blocking request. Provisioning includes a clone that can run
    // for minutes on a large repo; doing it inside the POST meant the user
    // watched a dead dialog and a ten-minute in-flight request sat at the mercy
    // of any intermediary. Now every step is reported on the same stream the
    // local create uses, so the dialog needs one code path for both.
    const job = app.deps.jobs.start('remote-worktree.create', async (ctx) => {
      // Ask the runner what it is BEFORE declaring the plan: a sandbox-capable
      // runner appends two steps (detect, build) and the build is the longest
      // thing in the whole job — minutes of image pulling on a first run. Those
      // used to arrive as detail text under "Finalizing", which the user read
      // as a hang. An older runner without /api/capabilities is unsandboxed.
      const [spaces, caps] = await Promise.all([
        runner.fetch<{ activeWorkspaceId: string | null; workspaces: { id: string }[] }>(
          body.runnerId,
          '/api/workspaces',
        ),
        runner
          .fetch<{ sandbox?: { runtime: string } | false }>(body.runnerId, '/api/capabilities')
          .catch(() => ({ sandbox: false as const })),
      ]);
      const sandboxed = !!caps.sandbox;
      // Hand a sandboxing runner this laptop's agent logins, so the container
      // never asks to log in. Started now so it lands before the runner creates
      // the sandbox; it never decides the create: any failure (key changed, old
      // runner, offline) is one fixed log line. Only to a runner already pinned
      // from the Sync button: a create never trusts a key on its own.
      const loginSync = sandboxed
        ? syncAgentLogins(body.runnerId, { fetch: runner.fetch }, 'auto').then(
            () => undefined,
            () => { app.deps.debugLog.log('agent-logins', `auto-sync to ${body.runnerId} skipped`); },
          )
        : Promise.resolve();
      const step = stepReporter(ctx, [
        { id: 'runner', label: `Checking ${body.runnerId}` },
        { id: 'clone', label: `Cloning ${repoLabel} on ${body.runnerId}` },
        { id: 'worktree', label: 'Creating git worktree' },
        { id: 'link', label: 'Linking node_modules' },
        { id: 'finalize', label: 'Finalizing' },
        ...(sandboxed
          ? [
              { id: 'sandbox-detect', label: 'Detecting sandbox deps' },
              { id: 'sandbox-build', label: 'Building sandbox (first time on a runner takes 10+ min)' },
            ]
          : []),
      ]);

      step('runner');
      const remoteWsId = spaces.activeWorkspaceId ?? spaces.workspaces[0]?.id;
      if (!remoteWsId) throw new AppError('VALIDATION', `runner ${body.runnerId} has no workspace`);

      // De-alias before handing the URL over: `git@github-strado:…` resolves only
      // through THIS machine's ssh config, and a runner would just fail to resolve
      // the host.
      const cloneUrl = await portableCloneUrl(localRepo.cloneUrl!, resolveSshAlias);
      // A fresh runner has no SSH key and no tokens. If this machine has a
      // token for the host (GitHub PAT, GitLab token), hand the runner the
      // HTTPS form of the remote plus that token; the cloud GitHub App still
      // wins on the runner when the org has it installed.
      const cloneCred = await cloneCredentialForRepo({ cloneUrl });

      step('clone');
      // Idempotent on the far side: an existing clone is registered, not re-cloned.
      const cloned = await runner.fetch<{ repo: { id: string }; alreadyRegistered: boolean; path: string }>(
        body.runnerId,
        `/api/w/${encodeURIComponent(remoteWsId)}/repos/clone`,
        {
          method: 'POST',
          body: {
            url: cloneCred?.url ?? cloneUrl,
            ...(cloneCred ? { credential: cloneCred.credential } : {}),
            // Paths are machine-local. Everything else is portable and avoids
            // a redundant checkout+detect cycle on sandbox-capable runners.
            config: {
              id: localRepo.id,
              name: localRepo.name,
              projectSubdir: localRepo.projectSubdir,
              startCommand: localRepo.startCommand,
              defaultPort: localRepo.defaultPort,
              ...(localRepo.fixedPort !== undefined ? { fixedPort: localRepo.fixedPort } : {}),
              // Runners before the editor field was retired require it.
              editor: 'code',
              ...(localRepo.openUrl !== undefined ? { openUrl: localRepo.openUrl } : {}),
              ...(localRepo.envProfiles !== undefined ? { envProfiles: localRepo.envProfiles } : {}),
              ...(localRepo.defaultEnvProfile !== undefined
                ? { defaultEnvProfile: localRepo.defaultEnvProfile }
                : {}),
            },
          },
          timeoutMs: 10 * 60_000,
        },
      );
      if (cloned.alreadyRegistered) step.detail('already on this runner');

      // The user's own credentials for the sandbox: model key, git identity, and
      // a push token answered via GIT_ASKPASS. Assembled locally (never leaves
      // this machine except into the runner's 0600 env-file) and validated again
      // on the runner's CreateBody. Omitted entirely when there's nothing to send.
      // Keyed on the DE-ALIASED remote, same as the clone credential above: a
      // local `git@github-personal:…` remote is still github.com, and the
      // runner's worktree step fetches with THIS token when the org has no
      // GitHub App — with the alias host it found no token, and a private repo
      // that had just cloned fine failed one step later as "cannot authenticate".
      const sandboxEnv = await sandboxEnvForRepo({ ...localRepo, cloneUrl });
      // A head start, not a gate: a fresh runner may be slow to store the
      // logins, and the create must not stall on it.
      await waitAtMost(loginSync, LOGIN_SYNC_WAIT_MS);

      const { jobId } = await runner.fetch<{ jobId: string }>(
        body.runnerId,
        `/api/w/${encodeURIComponent(remoteWsId)}/worktrees`,
        {
          method: 'POST',
          body: {
            repoId: cloned.repo.id,
            ticketId: body.ticketId,
            title: body.title,
            sourceBranch: body.sourceBranch,
            // Branch off the runner's own copy of the repo, never a local path.
            sourceWorktree: cloned.path,
            ...(body.ticketProvider ? { ticketProvider: body.ticketProvider } : {}),
            ...(body.port ? { port: body.port } : {}),
            ...(body.env ? { env: body.env } : {}),
            ...(Object.keys(sandboxEnv).length ? { sandboxEnv } : {}),
          },
        },
      );

      step('worktree');
      const { httpBase, ticket } = await runner.credential(body.runnerId);
      // Follow the runner's own job so its steps appear in the same list.
      const made = await followRemoteJob(
        `${httpBase}/events/jobs/${encodeURIComponent(jobId)}?ticket=${ticket}`,
        forwardRemoteSteps(step, 'worktree'),
      );

      // An old runner that sends no step ids never advanced us past 'worktree';
      // close the plan out here. A sandboxed runner ended on its own last step.
      if (!sandboxed) step('finalize');
      // The new worktree's path on the runner, so the window can file it under the open Focus.
      const madePath = made && typeof made === 'object' && typeof (made as { path?: unknown }).path === 'string'
        ? (made as { path: string }).path
        : undefined;
      return { runnerId: body.runnerId, remoteWsId, clonedTo: cloned.path, ...(madePath ? { path: madePath } : {}) };
    });

    return { jobId: job.id };
  });

  const RemoteRebuild = z.object({
    runnerId: z.string().min(1).max(64),
    remoteWsId: z.string().min(1),
    path: z.string().min(1),
    /** LOCAL repo id, so the user's credentials can be re-sent for the container. */
    repoId: z.string().optional(),
  });

  /**
   * Rebuild the sandbox of a worktree on a runner — the retry for a failed
   * first build. Same two steps the runner reports, same credential bundle
   * the create sends, so the rebuilt container is indistinguishable from one
   * that worked the first time.
   */
  app.post('/api/w/:ws/remote-worktrees/rebuild-sandbox', async (req) => {
    const { ws } = z.object({ ws: z.string().min(1) }).parse(req.params);
    const body = RemoteRebuild.parse(req.body);
    const stores = await app.deps.registry.get(ws);
    const localRepo = body.repoId ? (await stores.repos.list()).find((r) => r.id === body.repoId) : undefined;

    const job = app.deps.jobs.start('remote-worktree.sandbox', async (ctx) => {
      const step = stepReporter(ctx, [
        { id: 'sandbox-detect', label: 'Detecting sandbox deps' },
        { id: 'sandbox-build', label: 'Building sandbox (first time on a runner takes 10+ min)' },
      ]);
      step('sandbox-detect');
      // De-aliased for the same reason as the create flow: the token lookup is
      // by real host.
      const sandboxEnv = localRepo
        ? await sandboxEnvForRepo({
            ...localRepo,
            cloneUrl: localRepo.cloneUrl ? await portableCloneUrl(localRepo.cloneUrl, resolveSshAlias) : localRepo.cloneUrl,
          })
        : {};
      const { jobId } = await runner.fetch<{ jobId: string }>(
        body.runnerId,
        `/api/w/${encodeURIComponent(body.remoteWsId)}/worktrees/${encodeURIComponent(body.path)}/sandbox`,
        { method: 'POST', body: Object.keys(sandboxEnv).length ? { sandboxEnv } : {} },
      );
      const { httpBase, ticket } = await runner.credential(body.runnerId);
      await followRemoteJob(
        `${httpBase}/events/jobs/${encodeURIComponent(jobId)}?ticket=${ticket}`,
        forwardRemoteSteps(step, 'sandbox-detect'),
      );
      return { runnerId: body.runnerId, path: body.path };
    });

    return { jobId: job.id };
  });

  app.post('/api/runners/:id/revoke', async (req) => {
    const { id } = RunnerParams.parse(req.params);
    const t = await token();
    return cloud<{ ok: boolean }>('/v1/runners/revoke', { method: 'POST', body: { token: t, runnerId: id } });
  });

  return runner;
}
