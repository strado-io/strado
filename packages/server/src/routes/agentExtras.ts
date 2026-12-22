import type { FastifyInstance } from 'fastify';
import type { RunnerFetch } from '../services/runnerFetch.js';

export async function registerAgentExtrasRoutes(app: FastifyInstance, { runnerFetch }: { runnerFetch: RunnerFetch }): Promise<void> {
  void app; void runnerFetch;
}
