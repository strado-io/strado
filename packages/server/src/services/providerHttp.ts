// What the GitLab and GitHub services share: the saved-token file, the guarded
// fetch, and a small worker pool for calls to them.
import fsp from 'node:fs/promises';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { clearHostHealth, hostReachable, markHostUnreachable } from './providerHealth.js';
import { stateFile, writePrivateFile } from './stateFiles.js';

const TokensSchema = z.record(z.string(), z.object({ token: z.string().min(1) }));
export type ProviderTokens = z.infer<typeof TokensSchema>;

/** Tokens by host (GitHub: also by host/owner), in one private file. */
export function tokenStore(name: string) {
  const file = () => stateFile(name);
  const read = async (): Promise<ProviderTokens> => {
    try {
      return TokensSchema.parse(JSON.parse(await fsp.readFile(file(), 'utf8')));
    } catch {
      return {};
    }
  };
  const write = (tokens: ProviderTokens) => writePrivateFile(file(), JSON.stringify(tokens, null, 2));
  return {
    path: file,
    read,
    async set(key: string, token: string): Promise<void> {
      await write({ ...(await read()), [key]: { token } });
    },
    async remove(key: string): Promise<void> {
      const tokens = await read();
      if (!(key in tokens)) return;
      delete tokens[key];
      await write(tokens);
    },
  };
}

// An unreachable host (VPN off, DNS blackhole) otherwise hangs the TCP
// connect for ~75s per request and stalls everything queued behind it.
const REQUEST_TIMEOUT_MS = 10_000;

/** One call to `name` ("GitLab") at `host`, behind the reachability breaker. */
export async function providerFetch(
  name: string, host: string, url: string, headers: Record<string, string>, init?: RequestInit,
): Promise<Response> {
  // A host we just failed to reach is refused without touching the network:
  // one blackholed repo would otherwise cost 10s per call, per worktree, per
  // poll tick — enough to keep every browser socket parked.
  if (!(await hostReachable(host))) {
    throw new AppError('VALIDATION', `${name} at ${host} is unreachable — check your network/VPN`);
  }
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { ...headers, ...(init?.headers ?? {}) },
    });
  } catch (err) {
    // A caller-supplied abort is the caller giving up, not the host failing.
    if (init?.signal?.aborted) throw err;
    markHostUnreachable(host);
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new AppError('VALIDATION', `${name} at ${host} did not respond within 10s — check your network/VPN`);
    }
    throw err;
  }
  // Any response at all proves the host is reachable — even a 401.
  clearHostHealth(host);
  return res;
}

/** Runs `worker` over `items`, at most `limit` at a time, keeping their order. */
export async function mapConcurrent<T, R>(
  items: T[], limit: number, worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(items.length);
  let cursor = 0;
  const run = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await worker(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return output;
}
