export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

// Hits are kept briefly so the 60s browser poll (possibly from several tabs)
// doesn't hammer the provider; misses much longer — worktrees whose ticket ids
// aren't real issues would otherwise be asked about on every poll, forever.
const HIT_TTL_MS = 45_000;
const MISS_TTL_MS = 10 * 60_000;

/** What one provider last said about each key, for the dashboard's batch lookup. */
export function createIssueCache<I extends { key: string }>() {
  const cache = new Map<string, { at: number; issue: I | null }>();
  return {
    /** For a changed connection: another site has other issues under the same keys. */
    clear: () => cache.clear(),
    put: (issue: I) => { cache.set(issue.key, { at: Date.now(), issue }); },
    /** Only for a key the provider says does not exist, never for a failed lookup. */
    putMissing: (key: string) => { cache.set(key, { at: Date.now(), issue: null }); },
    /** The valid keys (100 at most), split into what is known and what to ask for. */
    split(keys: string[]): { issues: Record<string, I>; missing: string[]; unknown: string[] } {
      const now = Date.now();
      const issues: Record<string, I> = {};
      const missing: string[] = [];
      const unknown: string[] = [];
      for (const k of [...new Set(keys.map((key) => key.toUpperCase()))].filter((key) => KEY_PATTERN.test(key)).slice(0, 100)) {
        const hit = cache.get(k);
        if (hit?.issue && now - hit.at < HIT_TTL_MS) issues[k] = hit.issue;
        else if (hit?.issue === null && now - hit.at < MISS_TTL_MS) missing.push(k);
        else unknown.push(k);
      }
      return { issues, missing, unknown };
    },
  };
}
