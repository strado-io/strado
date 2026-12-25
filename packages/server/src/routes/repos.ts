import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { mintRunId, RepoConfigSchema, type RepoConfigStore } from '../repoConfig.js';
import { backfillCloneUrls } from '../services/repoBackfill.js';
import { detectRepo, uniqueRepoId } from '../services/repoDetect.js';
import { AppError } from '../errors.js';
import { githubProjectFromCloneUrl, runnerGitCredential } from '../services/runnerGitCredential.js';
import { explainCloneFailure } from '../services/cloneAuthHint.js';
import { ensureBareRepo, sandboxReposDir } from '../services/sandbox/bareRepo.js';
import { matchRepo } from '../services/repoIdentity.js';

const PortableRepoConfig = RepoConfigSchema.omit({ path: true, cloneUrl: true });

const DetectBody = z.object({ path: z.string().min(1) });
const CloneBody = z.object({
  url: z.string().min(1).max(2048),
  // Absolute target dir; omitted means <STRADO_REPOS_DIR|~/repos>/<name>.
  dest: z.string().min(1).max(4096).optional(),
  // Parent directory selected by the compact clone dialog. The repository
  // name derived from the URL is appended on the server.
  parent: z.string().min(1).max(4096).optional(),
  // A controller creating a worktree on a sandbox-capable runner already has
  // this machine-independent config. Supplying it lets the runner register a
  // hidden bare backing repository without first materialising a redundant
  // main checkout solely so detectRepo can rediscover the same values.
  config: PortableRepoConfig.optional(),
  // The desktop's own token for this host, so a fresh runner (no SSH key, no
  // tokens) can clone a private repo. Used only when the cloud has no GitHub
  // App installation for it; never written to disk here.
  credential: z.object({ username: z.string().min(1).max(200), password: z.string().min(1).max(4096) }).optional(),
});
const CreateBody = z.object({
  name: z.string().trim().min(1).max(120),
  parent: z.string().trim().min(1).max(4096).optional(),
});

/** Registers the repo at `dir` under a free id, unless it is there already. */
async function registerDetected(store: RepoConfigStore, dir: string) {
  const { warnings, ...detected } = await detectRepo(dir);
  const known = await store.list();
  const existing = known.find((r) => r.path === detected.path);
  if (existing) return { repo: existing, warnings, alreadyRegistered: true };
  const id = uniqueRepoId(detected.id, detected.path, new Set(known.map((r) => r.id)));
  return { repo: await store.add({ ...detected, id }), warnings, alreadyRegistered: false };
}

export async function registerReposRoutes(app: FastifyInstance) {
  app.get('/repos', async (req) => {
    const store = req.workspace!.stores.repos;
    // Runs at most once per repo (the answer, including "no origin", is stored).
    // Recheck a previous null: an origin may have been added after the repo was
    // registered, and remote-runner creation depends on seeing that change.
    const repos = await backfillCloneUrls(store, await store.list(), { recheckNull: true });
    return { repos };
  });

  app.post('/repos/detect', async (req) => {
    const body = DetectBody.parse(req.body);
    const detected = await detectRepo(body.path);
    const existing = await req.workspace!.stores.repos.list();
    // Propose a free id rather than warning and making the user invent one.
    const unique = uniqueRepoId(detected.id, detected.path, new Set(existing.map((r) => r.id)));
    if (unique !== detected.id) {
      detected.warnings.push(`id "${detected.id}" is taken by another repo — using "${unique}" instead`);
      detected.id = unique;
    }
    return detected;
  });

  // Clone a repo onto THIS machine and register it in one step. The point of
  // the flow: a runner provisions repos itself (with its own credentials)
  // instead of the user SSHing in to clone by hand.
  app.post('/repos/clone', async (req, reply) => {
    const body = CloneBody.parse(req.body);
    const github = githubProjectFromCloneUrl(body.url);
    // GitHub App first (short-lived, repo-scoped), the desktop's token second.
    // A cloud outage falls through to the second (or to none): an existing
    // clone is registered either way, and a first clone of a private repo
    // fails with the auth hint rather than a cloud error.
    let appCredential: Awaited<ReturnType<typeof runnerGitCredential>> = null;
    let cloudOffline = false;
    if (github) {
      try {
        appCredential = await runnerGitCredential('github.com', github.projectPath, 'read');
      } catch (err) {
        if (!(err instanceof AppError) || err.code !== 'CLOUD_UNREACHABLE') throw err;
        cloudOffline = true;
      }
    }
    const credential = appCredential
      ? { username: appCredential.username, password: appCredential.token }
      : body.credential ?? null;
    const cloneUrl = appCredential && github ? github.httpsUrl : body.url;

    // Runner provisioning for sandboxed worktrees needs Git's object store,
    // not a second visible checkout of main. Keep the general clone endpoint's
    // old behavior unless both conditions prove this is that internal flow:
    // the caller supplied portable config AND this machine actually sandboxes.
    if (body.config && app.deps.sandbox) {
      const store = req.workspace!.stores.repos;
      const known = await store.list();
      const existing = matchRepo(
        body.url,
        known.map((repo) => ({ repo, cloneUrl: repo.cloneUrl })),
      );
      const repoId = existing?.id
        ?? uniqueRepoId(body.config.id, body.url, new Set(known.map((repo) => repo.id)));
      const bare = await ensureBareRepo({
        reposDir: sandboxReposDir(app.deps.homeStateDir),
        repoId,
        cloneUrl,
        credential: credential ?? undefined,
        fetch: cloudOffline ? 'best-effort' : 'required',
      }).catch((err) => {
        throw explainCloneFailure(err, cloneUrl) ?? err;
      });
      if (existing) {
        return reply.code(200).send({
          repo: existing,
          warnings: [],
          alreadyRegistered: true,
          path: bare,
          backing: 'bare',
        });
      }
      const created = await store.add({
        ...body.config,
        id: repoId,
        path: bare,
        // Store the portable URL the runner can actually use, never a
        // controller-only SSH alias from the original RepoConfig.
        cloneUrl: body.url,
      });
      return reply.code(200).send({
        repo: created,
        warnings: [],
        alreadyRegistered: false,
        path: bare,
        backing: 'bare',
      });
    }

    const { cloneRepo } = await import('../services/repoClone.js');
    const cloned = await cloneRepo({
      url: cloneUrl,
      dest: body.dest,
      parent: body.parent,
      credential: credential ?? undefined,
    }).catch((err) => {
      // The hint is about a runner; on this machine cloneRepo's own message is the right one.
      throw (process.env.STRADO_RUNNER === '1' ? explainCloneFailure(err, cloneUrl) : null) ?? err;
    });
    const { repo, warnings, alreadyRegistered } = await registerDetected(req.workspace!.stores.repos, cloned.path);
    return reply.code(200).send({ repo, warnings, alreadyRegistered, path: cloned.path });
  });

  app.post('/repos/create', async (req, reply) => {
    const body = CreateBody.parse(req.body);
    const { createLocalRepo } = await import('../services/repoCreate.js');
    const createdProject = await createLocalRepo(body);
    const { repo, alreadyRegistered } = await registerDetected(req.workspace!.stores.repos, createdProject.path);
    return reply.code(200).send({ repo, path: repo.path, alreadyRegistered: alreadyRegistered || createdProject.alreadyPresent });
  });

  app.post('/repos', async (req, reply) => {
    const created = await req.workspace!.stores.repos.add(RepoConfigSchema.parse(req.body));
    return reply.code(200).send(created);
  });

  app.patch<{ Params: { id: string } }>('/repos/:id', async (req) => {
    const patch = req.body as Record<string, unknown>;
    return req.workspace!.stores.repos.patch(req.params.id, patch);
  });

  // The repo's run commands, replaced as a list (its order is the tabs'; the
  // first is the default Run). A row without an id gets one from its name.
  const RunCommandsBody = z.object({
    runCommands: z.array(z.object({
      id: z.string().trim().min(1).max(80).optional(),
      name: z.string().max(80),
      command: z.string().max(4000),
      envFile: z.string().trim().min(1).max(500).nullable().optional(),
    })).max(50),
  });
  app.put<{ Params: { id: string } }>('/repos/:id/run-commands', async (req) => {
    const body = RunCommandsBody.parse(req.body);
    const taken = new Set(body.runCommands.flatMap((c) => (c.id ? [c.id] : [])));
    const runCommands = body.runCommands.map((c) => ({
      id: c.id ?? mintRunId(c.name, taken),
      name: c.name.trim(),
      command: c.command.trim(),
      ...(c.envFile ? { envFile: c.envFile } : {}),
    }));
    const repo = await req.workspace!.stores.repos.patch(req.params.id, { runCommands });
    return { runCommands: repo.runCommands ?? [] };
  });

  app.delete<{ Params: { id: string } }>('/repos/:id', async (req, reply) => {
    await req.workspace!.stores.repos.remove(req.params.id);
    return reply.code(204).send();
  });
}
