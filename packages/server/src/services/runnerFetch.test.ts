// A remote runner's error response should reach the caller as the SAME
// named AppError code it was raised with on the far side (CONFIG_UNPARSEABLE,
// PATH_FORBIDDEN, …) — not flattened to a generic VALIDATION/400, which would
// defeat any UI keyed on the code for a request that happens to be forwarded
// to a remote host. See routes/agentConfig.ts, the first caller that cares.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunnerFetch } from './runnerFetch.js';
import { AppError } from '../errors.js';

const TICKET_RES = { ticket: 'tkt-1', httpBase: 'https://fake-runner.test', expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };

function makeRunnerFetch() {
  const cloud = vi.fn(async () => TICKET_RES);
  const token = vi.fn(async () => 'a'.repeat(64));
  return createRunnerFetch({ cloud: cloud as never, token, timeoutMs: 5_000 });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runnerFetch — far-side error code propagation', () => {
  it.each([
    ['CONFIG_UNPARSEABLE', 409],
    ['PATH_FORBIDDEN', 403],
    ['CONFLICT', 409], // so the Skills page can say the file changed
  ])('propagates %s and its own http status, not a flattened VALIDATION', async (code, status) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code, message: 'no' } }),
      { status, headers: { 'content-type': 'application/json' } },
    )));
    await expect(makeRunnerFetch().fetch('runner-1', '/api/x')).rejects.toMatchObject({ code, httpStatus: status });
  });

  it('says a runner that never answers timed out', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    })));
    await expect(makeRunnerFetch().fetch('runner-1', '/api/x', { timeoutMs: 10 })).rejects.toMatchObject({ code: 'CLOUD_UNREACHABLE', message: expect.stringContaining('(timed out)') });
  });

  it('still falls back to VALIDATION for a body with no code (the prior, existing behavior)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { message: 'no such session' } }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    )));
    const runner = makeRunnerFetch();
    const err: unknown = await runner.fetch('runner-1', '/api/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('VALIDATION');
    expect((err as AppError).httpStatus).toBe(400);
    expect((err as AppError).message).toBe('runner-1: no such session');
    expect((err as AppError).details).toEqual({ runnerStatus: 500 });
  });

  it.each([
    'SOME_FUTURE_CODE',
    'toString', // inherited by every object: `code in ErrorCode` would take it, with a function for a status
    'LOCKFILE_MISMATCH', // real, but its status is 200: a failed request must never answer that
  ])('falls back to VALIDATION for the unlisted code %s', async (code) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code, message: 'huh' } }),
      { status: 422, headers: { 'content-type': 'application/json' } },
    )));
    await expect(makeRunnerFetch().fetch('runner-1', '/api/x')).rejects.toMatchObject({ code: 'VALIDATION', httpStatus: 400 });
  });

  it('falls back to VALIDATION for a non-JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('plain text failure', { status: 500 })));
    const runner = makeRunnerFetch();
    await expect(runner.fetch('runner-1', '/api/x')).rejects.toMatchObject({ code: 'VALIDATION', httpStatus: 400 });
  });

  it('still maps a 503 to CLOUD_UNREACHABLE regardless of body shape', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'CONFIG_UNPARSEABLE', message: 'irrelevant' } }),
      { status: 503 },
    )));
    const runner = makeRunnerFetch();
    await expect(runner.fetch('runner-1', '/api/x')).rejects.toMatchObject({ code: 'CLOUD_UNREACHABLE', httpStatus: 502 });
  });
});
