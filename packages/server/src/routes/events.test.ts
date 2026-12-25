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
});
