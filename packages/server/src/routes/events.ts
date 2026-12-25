import { FastifyInstance, FastifyReply } from 'fastify';
import { AppError, toResponse } from '../errors.js';

const HEARTBEAT_MS = 15_000;

function openStream(reply: FastifyReply) {
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  // Node buffers the head until the first body write; an SSE client's
  // connection promise (fetch(), EventSource) does not settle until it sees
  // it, and here that could be as late as this stream's first real event —
  // possibly never. Force it onto the wire now.
  reply.raw.flushHeaders();
}

function writeEvent(reply: FastifyReply, event: string, data: unknown) {
  reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function registerEventRoutes(app: FastifyInstance) {
  app.get('/events/worktrees', async (req, reply) => {
    openStream(reply);
    const unsubscribe = app.deps.bus.on('worktrees', (evt) => writeEvent(reply, evt.type, evt.data));
    const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
    req.raw.on('close', () => {
      clearInterval(beat);
      unsubscribe();
      reply.raw.end();
    });
    return reply;
  });

  app.get('/events/workspaces', async (req, reply) => {
    openStream(reply);
    const unsubscribe = app.deps.bus.on('workspaces', (evt) => writeEvent(reply, evt.type, evt.data));
    const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
    req.raw.on('close', () => { clearInterval(beat); unsubscribe(); reply.raw.end(); });
    return reply;
  });

  // Output from an onboarding-driven prerequisite install. Same shape as the
  // channels above: whatever the installer emits, verbatim.
  app.get('/events/env-install', async (req, reply) => {
    openStream(reply);
    const unsubscribe = app.deps.bus.on('envInstall', (evt) => writeEvent(reply, evt.type, evt.data));
    const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
    req.raw.on('close', () => { clearInterval(beat); unsubscribe(); reply.raw.end(); });
    return reply;
  });

  app.get<{ Params: { encodedPath: string } }>(
    '/events/logs/:encodedPath',
    async (req, reply) => {
      const target = req.params.encodedPath;
      openStream(reply);
      const snapshot = app.deps.proc.snapshot(target, 200);
      for (const line of snapshot) writeEvent(reply, 'log', { stream: 'stdout', line });
      const unsubscribe = app.deps.bus.on(`logs:${target}`, (evt) => writeEvent(reply, evt.type, evt.data));
      const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
      req.raw.on('close', () => {
        clearInterval(beat);
        unsubscribe();
        reply.raw.end();
      });
      return reply;
    },
  );

  // Step 8: task and escalation events; `peer.*` (a tab
  // registered or died, ids only) lets the UI refresh its roster. No other
  // `message.*`: those stay private to the sender/recipient's own pull/hook.
  // `ws` filters to one workspace; omitted, every workspace's events stream.
  app.get<{ Querystring: { ws?: string } }>('/events/intercom', async (req, reply) => {
    openStream(reply);
    const ws = typeof req.query?.ws === 'string' && req.query.ws.length > 0 ? req.query.ws : null;
    const unsubscribe = app.deps.bus.on('intercom', (evt) => {
      const type = String(evt.type);
      // The dock's Line view: "the feed changed, refetch". Scope only — no
      // ids, no parties, no body; the hub reads the list through its route.
      if (type === 'message.queued') {
        const d = evt.data as { id?: unknown; scopeId?: unknown; from?: unknown; to?: unknown; kind?: unknown; replyTo?: unknown };
        if (typeof d.scopeId !== 'string' || (ws !== null && d.scopeId !== ws)) return;
        writeEvent(reply, 'feed.changed', { scopeId: d.scopeId });
        // An answer to the human's own question is the hub's mail: the box
        // waits for it. Ids only; the body is read through the feed route.
        if (d.to === 'human' && d.kind === 'reply') {
          writeEvent(reply, 'message.queued', { id: d.id, scopeId: d.scopeId, from: d.from, to: d.to, kind: d.kind, replyTo: d.replyTo });
        }
        return;
      }
      if (!type.startsWith('task.') && !type.startsWith('escalation.') && !type.startsWith('peer.') && type !== 'station.changed') return;
      const data = evt.data as { scopeId?: unknown };
      if (ws !== null && data.scopeId !== ws) return;
      writeEvent(reply, type, evt.data);
    });
    const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
    req.raw.on('close', () => { clearInterval(beat); unsubscribe(); reply.raw.end(); });
    return reply;
  });

  app.get<{ Params: { jobId: string } }>(
    '/events/jobs/:jobId',
    async (req, reply) => {
      const id = req.params.jobId;
      openStream(reply);
      const existing = app.deps.jobs.get(id);
      // Job creation and the first progress frame commonly happen before the
      // browser has opened this EventSource. Replaying the latest frame keeps
      // fast failures legible instead of delivering an error with no step list.
      if (existing?.progress) writeEvent(reply, 'progress', existing.progress);
      // Jobs live in memory: after a restart nothing will ever end this one.
      if (!existing) {
        writeEvent(reply, 'error', toResponse(new AppError('NOT_FOUND', 'this job is no longer known: Strado restarted while it ran')).error);
        reply.raw.end();
        return reply;
      }
      if (existing.status === 'done' || existing.status === 'error') {
        // Match the live event shapes (services/jobs.ts): done carries
        // { result }, and a raw Error serializes to {}, hiding the
        // reason — send the structured { code, message } instead so clients
        // that subscribe after a fast failure still see why it failed.
        const failure = toResponse(existing.error).error;
        const data = existing.status === 'done'
          ? { result: existing.result }
          : existing.progress ? { ...failure, progress: existing.progress } : failure;
        writeEvent(reply, existing.status, data);
        reply.raw.end();
        return reply;
      }
      const unsubscribe = app.deps.bus.on(`job:${id}`, (evt) => {
        writeEvent(reply, evt.type, evt.data);
        if (evt.type === 'done' || evt.type === 'error') reply.raw.end();
      });
      const beat = setInterval(() => reply.raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
      req.raw.on('close', () => {
        clearInterval(beat);
        unsubscribe();
      });
      return reply;
    },
  );
}
