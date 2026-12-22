// Settings → Skills: adding, changing and removing plugins of the coding agents.
import type { FastifyInstance } from 'fastify';
import type { RunnerFetch } from '../services/runnerFetch.js';

export async function registerAgentPluginsRoutes(_app: FastifyInstance, _deps: { runnerFetch: RunnerFetch }): Promise<void> {}
