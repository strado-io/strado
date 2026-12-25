import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { claudeProjectDirs, claudeTranscripts, readClaudeEvents, type UsageEvent } from './claudeLogs.js';
import { codexRolloutFiles, readCodexEvents, type RateLimitSnapshot } from './codexLogs.js';
import { createPricer, normalizeModelId, type Pricer, type TokenCounts } from './pricing.js';
import type { PriceCatalog, PriceProvenance } from './priceCatalog.js';

export type Agent = 'claude' | 'codex';

export type WorktreeLabel = { path: string; label: string };

export type AgentTotals = { cost: number; tokens: number };

export type DayPoint = { date: string; claude: AgentTotals; codex: AgentTotals };

export type ModelRow = {
  id: string;
  agent: Agent;
  cost: number;
  tokens: number;
  /** Percent of total cost, or of total tokens when nothing has a price. */
  share: number;
  priced: boolean;
};

export type WorktreeRow = { label: string; path: string | null; cost: number; tokens: number };

export type UsageTotals = {
  cost: number;
  tokens: number;
  cachedInput: number;
  uncachedInput: number;
  cacheWrite: number;
  output: number;
  cacheSavings: number;
  /** How many times cheaper the cached run was; 1 when nothing was cached. */
  cacheSavingsMultiple: number;
};

export type UsageSummary = {
  range: { from: string; to: string };
  /** Which rate table priced these figures. */
  pricing: PriceProvenance;
  totals: UsageTotals;
  byAgent: Record<Agent, AgentTotals>;
  series: DayPoint[];
  models: ModelRow[];
  worktrees: WorktreeRow[];
  skipped: number;
  /** Bytes parsed on this call — 0 when everything came from the cache. */
  bytesRead: number;
};

/**
 * Per (date, model, price band) token totals for one log file, in a fixed tuple
 * so a cache covering months of transcripts stays small on disk:
 * [input, cacheWrite5m, cacheWrite1h, cacheRead, output].
 *
 * Deliberately tokens only. Money is computed when the summary is built, so a
 * rate the catalog corrects tomorrow reprices every day already parsed instead
 * of freezing yesterday's estimate into the cache.
 */
type Tally = [number, number, number, number, number];

/**
 * Buckets live under the file they came from. That is what makes a rewritten
 * log safe: dropping the file's entry drops exactly its contribution, where a
 * single global bucket map could only ever add.
 */
type FileState = {
  offset: number;
  size: number;
  mtimeMs: number;
  agent: Agent;
  /**
   * Session cwd. One log file is one session, so its turns share a directory;
   * if a session somehow moves, later turns keep the first cwd seen.
   */
  cwd: string;
  /** Model in force at the last read, so appended turns stay attributed. */
  model?: string;
  days: Record<string, Record<string, Tally>>;
  /**
   * The API calls (shortened hashes) this file was first to report, per day. A
   * message goes on over several lines and a resumed session copies the earlier
   * ones into a new file, so a call can come up again in a later read.
   */
  calls?: Record<string, string[]>;
};

type CacheShape = {
  version: number;
  files: Record<string, FileState>;
  codexRateLimits: RateLimitSnapshot | null;
  skipped: number;
};

const CACHE_VERSION = 8;
const DAY_MS = 86_400_000;
/** Longest window the UI offers, plus room; older days are dropped. */
const RETAIN_DAYS = 120;

const emptyCache = (): CacheShape => ({
  version: CACHE_VERSION,
  files: {},
  codexRateLimits: null,
  skipped: 0,
});

const dayKey = (ts: number): string => new Date(ts).toISOString().slice(0, 10);

/** Marks a tally whose turns billed at the long-context band. */
const LONG_BAND_SUFFIX = '#long';

/** How many recent rollouts the quota fast path looks at, and how far back. */
const SNAPSHOT_FILES = 5;
const SNAPSHOT_TAIL_BYTES = 256 * 1024;

const emptyTally = (): Tally => [0, 0, 0, 0, 0];

export type UsageStoreOptions = {
  /** Home dir holding `.claude` and `.codex`; `app.deps.agentHomeDir`. */
  agentHomeDir: string;
  /** Where the parse cache lives; `app.deps.homeStateDir`. */
  stateDir: string;
  /** Rates in force, refreshed by the price catalog. */
  catalog: PriceCatalog;
};

export type UsageStore = {
  summary(input: { days: number; worktrees: WorktreeLabel[] }): Promise<UsageSummary>;
  /**
   * Codex quota without a full parse: only the newest rollouts are read, and
   * only their tail. The toolbar's quota control cannot wait on a cold scan of
   * months of logs.
   */
  codexRateLimits(): Promise<RateLimitSnapshot | null>;
};

/**
 * Aggregates local agent logs into daily cost buckets.
 *
 * Session logs are append-only, so a file already parsed is re-read from its
 * last byte offset instead of from the top. That keeps the first call (which
 * may cross months of transcripts) the only expensive one; every refresh after
 * it reads only what the agents appended since.
 */
export function createUsageStore({ agentHomeDir, stateDir, catalog }: UsageStoreOptions): UsageStore {
  const cacheFile = path.join(stateDir, 'usage-cache.json');
  let loading: Promise<CacheShape> | null = null;
  let scanning: Promise<number> | null = null;

  /** One cache object for everyone, however many ask before it is read. */
  function load(): Promise<CacheShape> {
    loading ??= (async () => {
      try {
        const parsed = JSON.parse(await fsp.readFile(cacheFile, 'utf8')) as CacheShape;
        // A version bump means the tally shape, or how a turn is counted, changed;
        // a stale cache would report wrong numbers, so start over rather than migrate.
        return parsed.version === CACHE_VERSION ? parsed : emptyCache();
      } catch {
        return emptyCache();
      }
    })();
    return loading;
  }

  async function persist(state: CacheShape): Promise<void> {
    const cutoff = dayKey(Date.now() - RETAIN_DAYS * DAY_MS);
    for (const file of Object.values(state.files)) {
      for (const date of Object.keys(file.days)) {
        if (date < cutoff) delete file.days[date];
      }
      for (const date of Object.keys(file.calls ?? {})) {
        if (date < cutoff) delete file.calls![date];
      }
    }
    try {
      await fsp.mkdir(path.dirname(cacheFile), { recursive: true });
      await fsp.writeFile(cacheFile, JSON.stringify(state), 'utf8');
    } catch {
      // A read-only state dir costs a re-parse next time, nothing more.
    }
  }

  function add(file: FileState, event: UsageEvent, pricer: Pricer): void {
    const model = normalizeModelId(event.model);
    // A prompt past the model's long-context threshold bills the whole request
    // at the higher band. That is a property of the request, so it is decided
    // here and carried in the key; only the rates are looked up later.
    const key = pricer.band(model, event.tokens) === 'long' ? `${model}${LONG_BAND_SUFFIX}` : model;
    const date = dayKey(event.ts);
    const day = file.days[date] ?? (file.days[date] = {});
    const tally = day[key] ?? (day[key] = emptyTally());
    tally[0] += event.tokens.input;
    tally[1] += event.tokens.cacheWrite;
    tally[2] += event.tokens.cacheWrite1h;
    tally[3] += event.tokens.cacheRead;
    tally[4] += event.tokens.output;
    if (!file.cwd && event.cwd) file.cwd = event.cwd;
  }

  /**
   * The file's state to read from, or null when it has not changed. A file that
   * shrank was rewritten rather than appended to, so its tallies are discarded
   * and it is parsed again from the top.
   */
  async function pending(state: CacheShape, file: string, agent: Agent): Promise<FileState | null> {
    let stat: { size: number; mtimeMs: number };
    try {
      const s = await fsp.stat(file);
      stat = { size: s.size, mtimeMs: s.mtimeMs };
    } catch {
      return null;
    }
    const known = state.files[file];
    const fresh = (): FileState => ({
      offset: 0, size: stat.size, mtimeMs: stat.mtimeMs, agent, cwd: '', days: {},
    });
    if (!known) return fresh();
    if (stat.size < known.offset) return fresh();
    if (stat.size === known.size && stat.mtimeMs === known.mtimeMs) return null;
    return { ...known, size: stat.size, mtimeMs: stat.mtimeMs };
  }

  async function scanClaude(state: CacheShape, pricer: Pricer): Promise<number> {
    let bytes = 0;
    const root = path.join(agentHomeDir, '.claude', 'projects');
    const callsOf = (file: FileState | undefined) => Object.values(file?.calls ?? {}).flat();
    let counted: Set<string> | null = null; // built only when some file has something new
    for (const dir of await claudeProjectDirs(root)) {
      for (const file of await claudeTranscripts(dir)) {
        const next = await pending(state, file, 'claude');
        if (!next) continue;
        const { events, offset, skipped } = await readClaudeEvents(file, next.offset);
        bytes += offset - next.offset;
        state.skipped += skipped;
        counted ??= new Set(Object.values(state.files).flatMap(callsOf));
        // Read again from the top: what it had counted, it counts anew.
        if (next.offset === 0) for (const call of callsOf(state.files[file])) counted.delete(call);
        for (const event of events) {
          if (event.call) {
            const call = createHash('sha1').update(event.call).digest('base64url').slice(0, 10);
            if (counted.has(call)) continue;
            counted.add(call);
            ((next.calls ??= {})[dayKey(event.ts)] ??= []).push(call);
          }
          add(next, event, pricer);
        }
        next.offset = offset;
        state.files[file] = next;
      }
    }
    return bytes;
  }

  async function scanCodex(state: CacheShape, pricer: Pricer): Promise<number> {
    let bytes = 0;
    const root = path.join(agentHomeDir, '.codex', 'sessions');
    let newest: RateLimitSnapshot | null = state.codexRateLimits;
    for (const file of await codexRolloutFiles(root)) {
      const next = await pending(state, file, 'codex');
      if (!next) continue;
      const read = await readCodexEvents(file, next.offset, { cwd: next.cwd, model: next.model });
      bytes += read.offset - next.offset;
      state.skipped += read.skipped;
      for (const event of read.events) add(next, event, pricer);
      if (read.rateLimits && (!newest || read.rateLimits.capturedAt >= newest.capturedAt)) {
        newest = read.rateLimits;
      }
      next.offset = read.offset;
      next.model = read.model;
      if (!next.cwd && read.cwd) next.cwd = read.cwd;
      state.files[file] = next;
    }
    state.codexRateLimits = newest;
    return bytes;
  }

  /**
   * The newest rate-limit snapshot Codex wrote, read from the few most recently
   * touched rollouts. Cheap enough to sit behind a toolbar control: it stats the
   * rollout list and tail-reads at most `SNAPSHOT_FILES` of them.
   */
  async function newestCodexSnapshot(): Promise<RateLimitSnapshot | null> {
    const root = path.join(agentHomeDir, '.codex', 'sessions');
    const files = await codexRolloutFiles(root);
    const stamped: { file: string; mtimeMs: number; size: number }[] = [];
    for (const file of files) {
      try {
        const stat = await fsp.stat(file);
        stamped.push({ file, mtimeMs: stat.mtimeMs, size: stat.size });
      } catch {
        // Rotated away between listing and stat; nothing to read.
      }
    }
    stamped.sort((a, b) => b.mtimeMs - a.mtimeMs);

    let newest: RateLimitSnapshot | null = null;
    for (const { file, size } of stamped.slice(0, SNAPSHOT_FILES)) {
      // Rate limits ride on `token_count` events, so the end of the file is
      // where the current numbers are.
      const from = Math.max(0, size - SNAPSHOT_TAIL_BYTES);
      const read = await readCodexEvents(file, from);
      if (read.rateLimits && (!newest || read.rateLimits.capturedAt >= newest.capturedAt)) {
        newest = read.rateLimits;
      }
    }
    return newest;
  }

  /** One scan at a time: concurrent callers share the in-flight pass. */
  async function scan(pricer: Pricer): Promise<number> {
    if (scanning) return scanning;
    scanning = (async () => {
      const state = await load();
      const bytes = (await scanClaude(state, pricer)) + (await scanCodex(state, pricer));
      await persist(state);
      return bytes;
    })().finally(() => {
      scanning = null;
    });
    return scanning;
  }

  function aggregate(
    state: CacheShape,
    days: number,
    worktrees: WorktreeLabel[],
    bytesRead: number,
    pricer: Pricer,
    provenance: PriceProvenance,
  ): UsageSummary {
    const now = Date.now();
    const fromMs = now - (days - 1) * DAY_MS;
    const fromDate = dayKey(fromMs);

    const series = new Map<string, DayPoint>();
    for (let index = 0; index < days; index += 1) {
      const date = dayKey(fromMs + index * DAY_MS);
      series.set(date, { date, claude: { cost: 0, tokens: 0 }, codex: { cost: 0, tokens: 0 } });
    }

    const totals: UsageTotals = {
      cost: 0, tokens: 0, cachedInput: 0, uncachedInput: 0, cacheWrite: 0,
      output: 0, cacheSavings: 0, cacheSavingsMultiple: 1,
    };
    const byAgent: Record<Agent, AgentTotals> = {
      claude: { cost: 0, tokens: 0 },
      codex: { cost: 0, tokens: 0 },
    };
    const models = new Map<string, ModelRow>();
    const trees = new Map<string, WorktreeRow>();
    let fullRate = 0;

    /**
     * A session cwd may be a subdirectory of the worktree it belongs to, so the
     * longest matching prefix wins and a nested worktree keeps its own row.
     */
    const labelFor = (cwd: string): WorktreeLabel | null => {
      if (!cwd) return null;
      return worktrees
        .filter((tree) => cwd === tree.path || cwd.startsWith(`${tree.path}/`))
        .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
    };

    for (const file of Object.values(state.files)) {
      const match = labelFor(file.cwd);
      const treeKey = match ? match.path : 'unattributed';
      for (const [date, byModel] of Object.entries(file.days)) {
        const point = series.get(date);
        if (!point) continue;
        for (const [tallyKey, tally] of Object.entries(byModel)) {
          const [input, write5m, write1h, cacheRead, output] = tally;
          const band = tallyKey.endsWith(LONG_BAND_SUFFIX) ? 'long' : 'std';
          const model = band === 'long' ? tallyKey.slice(0, -LONG_BAND_SUFFIX.length) : tallyKey;
          const counts: TokenCounts = {
            input, cacheWrite: write5m, cacheWrite1h: write1h, cacheRead, output,
          };
          const { cost } = pricer.cost(model, counts, band);
          const atFullRate = pricer.fullRate(model, counts, band);
          const cacheWrite = write5m + write1h;
          const tokens = input + cacheWrite + cacheRead + output;

          point[file.agent].cost += cost;
          point[file.agent].tokens += tokens;
          byAgent[file.agent].cost += cost;
          byAgent[file.agent].tokens += tokens;

          totals.cost += cost;
          totals.tokens += tokens;
          totals.cachedInput += cacheRead;
          totals.uncachedInput += input;
          totals.cacheWrite += cacheWrite;
          totals.output += output;
          fullRate += atFullRate;

          const modelRow = models.get(model) ?? {
            id: model, agent: file.agent, cost: 0, tokens: 0, share: 0, priced: pricer.known(model),
          };
          modelRow.cost += cost;
          modelRow.tokens += tokens;
          models.set(model, modelRow);

          const treeRow = trees.get(treeKey) ?? {
            label: match ? match.label : 'Unattributed',
            path: match ? match.path : null,
            cost: 0,
            tokens: 0,
          };
          treeRow.cost += cost;
          treeRow.tokens += tokens;
          trees.set(treeKey, treeRow);
        }
      }
    }

    totals.cacheSavings = Math.max(0, fullRate - totals.cost);
    totals.cacheSavingsMultiple = totals.cost > 0 ? fullRate / totals.cost : 1;

    // Share is by cost, except when nothing in range has a price (an unpriced
    // model only) — then a token share is the honest fallback.
    const byCost = totals.cost > 0;
    const shareBase = byCost ? totals.cost : totals.tokens;
    const modelRows = [...models.values()]
      .map((row) => ({
        ...row,
        share: shareBase > 0 ? ((byCost ? row.cost : row.tokens) / shareBase) * 100 : 0,
      }))
      .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);

    return {
      range: { from: fromDate, to: dayKey(now) },
      pricing: provenance,
      totals,
      byAgent,
      series: [...series.values()],
      models: modelRows,
      worktrees: [...trees.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens),
      skipped: state.skipped,
      bytesRead,
    };
  }

  return {
    async summary({ days, worktrees }) {
      const { table, provenance } = await catalog.rates();
      const pricer = createPricer(table);
      const bytesRead = await scan(pricer);
      const state = await load();
      return aggregate(state, days, worktrees, bytesRead, pricer, provenance);
    },
    async codexRateLimits() {
      const state = await load();
      const fresh = await newestCodexSnapshot();
      // A cached snapshot only wins when nothing newer was written, so a
      // restarted Codex session still updates the bars.
      if (fresh && (!state.codexRateLimits || fresh.capturedAt >= state.codexRateLimits.capturedAt)) {
        state.codexRateLimits = fresh;
      }
      return state.codexRateLimits;
    },
  };
}
