import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createEventBus } from '../events/bus.js';
import { createJobQueue } from '../services/jobs.js';
import { registerEventRoutes } from './events.js';

describe('/events/jobs/:jobId', () => {
  it('replays a finished job in the shape its live done frame had', async () => {
    const bus = createEventBus();
    const jobs = createJobQueue(bus);
    const live: unknown[] = [];
    const app = Fastify() as unknown as FastifyInstance;
    app.decorate('deps', { bus, jobs } as unknown as FastifyInstance['deps']);
    await registerEventRoutes(app);
    const job = jobs.start('test', async () => ({ runnerId: 'r1' }));
    bus.on(`job:${job.id}`, (evt) => { if (evt.type === 'done') live.push(evt.data); });
    await jobs.wait(job.id);

    const { body } = await app.inject(`/events/jobs/${job.id}`);
    expect(live).toEqual([{ result: { runnerId: 'r1' } }]);
    expect(body).toBe(`event: done\ndata: ${JSON.stringify(live[0])}\n\n`);
    await app.close();
  });

  it('ends with an error for a job it does not know (the server restarted meanwhile)', async () => {
    const bus = createEventBus();
    const app = Fastify() as unknown as FastifyInstance;
    app.decorate('deps', { bus, jobs: createJobQueue(bus) } as unknown as FastifyInstance['deps']);
    await registerEventRoutes(app);
    const { body } = await app.inject('/events/jobs/gone');
    expect(body).toMatch(/^event: error\ndata: \{"code":"NOT_FOUND","message":"[^"]+"\}\n\n$/);
    await app.close();
  }, 3_000);
});

describe('/events/logs/:encodedPath', () => {
  it('streams the logs of a folder with a percent sign in its name', async () => {
    const app = Fastify() as unknown as FastifyInstance;
    const snapshot = (target: string) => [target];
    app.decorate('deps', { bus: createEventBus(), proc: { snapshot } } as unknown as FastifyInstance['deps']);
    await registerEventRoutes(app);
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const stop = new AbortController();
    const res = await fetch(`${origin}/events/logs/${encodeURIComponent('/a/100% a%20b')}`, { signal: stop.signal });
    expect(res.status).toBe(200);
    const { value } = await res.body!.getReader().read();
    expect(new TextDecoder().decode(value)).toBe('event: log\ndata: {"stream":"stdout","line":"/a/100% a%20b"}\n\n');
    stop.abort();
    await app.close();
  });
});
