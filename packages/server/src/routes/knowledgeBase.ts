import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { ownedTarget } from './ownership.js';
import { listMarkdownFiles, readMarkdownFile } from '../services/markdownIndex.js';

const FileQuery = z.object({ file: z.string().min(1) });

export async function registerKnowledgeBaseRoutes(app: FastifyInstance) {
  // The answer to a rejected path names no host path, so this log line is the only
  // record of the target and the roots it was checked against.
  async function resolveTargetSafe(req: FastifyRequest): Promise<string> {
    try {
      return await ownedTarget(app, req);
    } catch (err) {
      if (err instanceof AppError && err.code === 'PATH_FORBIDDEN') {
        const details = err.details as { target?: string; allowedRoots?: unknown } | undefined;
        const roots = Array.isArray(details?.allowedRoots) ? details.allowedRoots.join(', ') : undefined;
        app.deps.debugLog.log(
          'kb',
          `worktree rejected as not-owned-or-escaping: target=${details?.target}${roots ? ` allowedRoots=${roots}` : ''}`,
        );
      }
      throw err;
    }
  }

  app.get<{ Params: { encodedPath: string } }>('/worktrees/:encodedPath/kb/files', async (req) => {
    return listMarkdownFiles(await resolveTargetSafe(req), app.deps.debugLog);
  });

  app.get<{ Params: { encodedPath: string }; Querystring: { file?: string } }>(
    '/worktrees/:encodedPath/kb/file',
    async (req) => {
      const { file } = FileQuery.parse(req.query);
      const target = await resolveTargetSafe(req);
      try {
        return await readMarkdownFile(target, file);
      } catch (err) {
        // readMarkdownFile's own catches discard the errno, so this is the
        // only place the underlying cause is ever recorded. Logged
        // server-side only (may name absolute paths) — the error rethrown
        // below is unchanged, so the client-facing response never sees it.
        const code = err instanceof AppError ? err.code : 'UNKNOWN';
        const message = err instanceof Error ? err.message : String(err);
        app.deps.debugLog.log('kb', `file read failed for ${target} (file=${file}): ${code} ${message}`);
        throw err;
      }
    },
  );
}
