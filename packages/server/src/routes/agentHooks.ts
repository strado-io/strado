// Settings → Skills: adding, changing and removing hooks of the coding agents.
import type { FastifyInstance } from 'fastify';
import type { RunnerFetch } from '../services/runnerFetch.js';

export async function registerAgentHooksRoutes(_app: FastifyInstance, _deps: { runnerFetch: RunnerFetch }): Promise<void> {}
