// Cloud-backed relay auth: runner tokens and one-time attach codes are
// validated against strado-api's internal endpoints (same box, loopback).
// Verify results are cached briefly — allow 60s / deny 10s — so a runner's
// 30s pings don't hammer the API and a revoke lands within a minute.
import type { RelayAuth } from './server.js';

export interface CloudAuthOptions {
  /** strado-api base, e.g. http://127.0.0.1:8790 */
  apiUrl: string;
  internalSecret: string;
  /** Verify-cache TTLs; the allow TTL bounds revocation latency for a live tunnel's re-auth. */
  allowTtlMs?: number;
  denyTtlMs?: number;
  log?: (line: string) => void;
}

/** Remembers verdicts until they expire. Keys carry whatever credential a caller
 * sent, so expired ones are swept: otherwise wrong tickets grow the relay's
 * memory for as long as it runs. */
export function verdictCache(allowTtl: number, denyTtl: number) {
  const entries = new Map<string, { ok: boolean; until: number }>();
  let nextSweep = 0;
  return {
    get(key: string): boolean | undefined {
      const hit = entries.get(key);
      return hit && hit.until > Date.now() ? hit.ok : undefined;
    },
    set(key: string, ok: boolean): void {
      const now = Date.now();
      if (now >= nextSweep) {
        for (const [k, entry] of entries) if (entry.until <= now) entries.delete(k);
        nextSweep = now + denyTtl;
      }
      entries.set(key, { ok, until: now + (ok ? allowTtl : denyTtl) });
    },
    size: () => entries.size,
  };
}

export function cloudAuth(opts: CloudAuthOptions): RelayAuth {
  const log = opts.log ?? (() => {});
  const cache = verdictCache(opts.allowTtlMs ?? 60_000, opts.denyTtlMs ?? 10_000);

  const post = async (path: string, body: object): Promise<{ status: number; json: Record<string, unknown> }> => {
    // Bounded: a hung API call here hangs the runner's hello (and with it the
    // socket, which has no ping timer until it registers).
    const res = await fetch(`${opts.apiUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-secret': opts.internalSecret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      /* non-JSON error body */
    }
    return { status: res.status, json };
  };

  return {
    async verifyRunner(runnerId, token) {
      const key = `${runnerId}:${token}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const { status, json } = await post('/internal/runners/verify', { runnerId, runnerToken: token });
      // A denial is a 200 with ok:false. Anything else is API trouble, which
      // must not read as a revoked runner.
      if (status !== 200) throw new Error(`verify API returned ${status}`);
      const ok = json.ok === true;
      cache.set(key, ok);
      return ok;
    },

    async authorizeConnect(runnerId, credential) {
      // Attach codes are single-use — never cached.
      const { status, json } = await post('/internal/runners/attach-exchange', { code: credential });
      if (status !== 200) return false;
      return json.runnerId === runnerId;
    },

    async authorizeSocket(runnerId, ticket) {
      // Unlike attach codes these are reusable within their TTL, so caching is
      // both safe and necessary: a reconnect storm would otherwise verify once
      // per attempt. The allow TTL bounds how long a revoked runner's tickets
      // keep working.
      const key = `sock:${runnerId}:${ticket}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const { status, json } = await post('/internal/runners/socket-verify', { ticket });
      if (status >= 500) {
        // API trouble is not a denial: fail closed for this attempt without
        // caching, so the client's own retry recovers once the API is back.
        log(`socket-verify API returned ${status} for ${runnerId}`);
        return false;
      }
      const ok = status === 200 && json.runnerId === runnerId;
      cache.set(key, ok);
      return ok;
    },
  };
}

/** Fire-and-forget presence reporter for TunnelManager's online heartbeats. */
export function cloudPresenceReporter(opts: CloudAuthOptions): (runnerId: string) => void {
  return (runnerId) => {
    void fetch(`${opts.apiUrl}/internal/runners/online`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-secret': opts.internalSecret },
      body: JSON.stringify({ runnerId }),
    }).catch(() => {});
  };
}
