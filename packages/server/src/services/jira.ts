import fsp from 'node:fs/promises';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { createIssueCache, KEY_PATTERN } from './tickets/issueCache.js';
import { stateFile, writePrivateFile } from './stateFiles.js';

// Credentials live OUTSIDE the repo on purpose — the API token must never
// end up in git. Saved to ~/.strado/jira.json via the Jira Connection
// settings dialog (or by hand):
//   { "baseUrl": "https://yourorg.atlassian.net", "email": "you@org.com", "apiToken": "..." }
const ConfigSchema = z.object({
  baseUrl: z.string().url(),
  email: z.string().email(),
  apiToken: z.string().min(1),
});
export type JiraConfig = z.infer<typeof ConfigSchema>;

export type JiraIssue = {
  key: string;
  summary: string;
  status: string;
  // Jira's three status buckets: new (todo), indeterminate (in progress), done.
  category: 'new' | 'indeterminate' | 'done';
  assignee: string | null;
  priority: string | null;
  // Jira time tracking, human-form ("2d 4h") — null when not estimated/logged.
  estimate: string | null;
  timeSpent: string | null;
  remaining: string | null;
  // Seconds versions so the UI can draw Jira's progress bar.
  timeSpentSeconds: number | null;
  remainingSeconds: number | null;
};

const cache = createIssueCache<JiraIssue>();

class JiraBadRequest extends AppError {
  constructor() {
    super('SHELL_FAILED', 'Jira responded 400');
  }
}

export function jiraConfigPath(): string {
  // Honors the same override as the rest of the machine-local state so
  // isolated instances (fresh-user testing) don't see the real credentials.
  return stateFile('jira.json');
}

export async function readJiraConfig(): Promise<JiraConfig | null> {
  try {
    const raw = await fsp.readFile(jiraConfigPath(), 'utf8');
    return ConfigSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

// Validates the credentials against Jira before persisting; a typo'd token
// should fail loudly here, not as mystery VALIDATION errors on every poll.
export async function writeJiraConfig(input: unknown): Promise<{ accountName: string }> {
  const cfg = ConfigSchema.parse(input);
  const me = (await jiraFetch(cfg, '/rest/api/3/myself')) as { displayName?: string };
  await writePrivateFile(jiraConfigPath(), JSON.stringify(cfg, null, 2));
  cache.clear();
  return { accountName: me?.displayName ?? cfg.email };
}

export async function testJiraConfig(): Promise<{ accountName: string }> {
  const cfg = await readJiraConfig();
  if (!cfg) throw new AppError('VALIDATION', 'Jira is not connected');
  const me = (await jiraFetch(cfg, '/rest/api/3/myself')) as { displayName?: string };
  return { accountName: me?.displayName ?? cfg.email };
}

function authHeaders(cfg: JiraConfig): Record<string, string> {
  const token = Buffer.from(`${cfg.email}:${cfg.apiToken}`).toString('base64');
  return { authorization: `Basic ${token}`, accept: 'application/json' };
}

type IssueFields = {
  summary?: string;
  status?: { name?: string; statusCategory?: { key?: string } };
  assignee?: { displayName?: string } | null;
  priority?: { name?: string } | null;
  timetracking?: {
    originalEstimate?: string;
    timeSpent?: string;
    remainingEstimate?: string;
    timeSpentSeconds?: number;
    remainingEstimateSeconds?: number;
  } | null;
};

function toIssue(key: string, fields: IssueFields | undefined): JiraIssue {
  const catKey = fields?.status?.statusCategory?.key;
  return {
    key: key.toUpperCase(),
    summary: fields?.summary ?? '',
    status: fields?.status?.name ?? 'Unknown',
    category: catKey === 'done' ? 'done' : catKey === 'indeterminate' ? 'indeterminate' : 'new',
    assignee: fields?.assignee?.displayName ?? null,
    priority: fields?.priority?.name ?? null,
    estimate: fields?.timetracking?.originalEstimate ?? null,
    timeSpent: fields?.timetracking?.timeSpent ?? null,
    remaining: fields?.timetracking?.remainingEstimate ?? null,
    timeSpentSeconds: fields?.timetracking?.timeSpentSeconds ?? null,
    remainingSeconds: fields?.timetracking?.remainingEstimateSeconds ?? null,
  };
}

async function jiraFetch(cfg: JiraConfig, pathname: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${cfg.baseUrl}${pathname}`, {
    ...init,
    headers: { ...authHeaders(cfg), ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  });
  if (res.status === 404) throw new AppError('NOT_FOUND', 'Jira issue not found');
  if (res.status === 401 || res.status === 403) {
    throw new AppError('VALIDATION', 'Jira rejected the credentials — update them in Jira Connection settings');
  }
  if (res.status === 400) throw new JiraBadRequest();
  if (!res.ok) throw new AppError('SHELL_FAILED', `Jira responded ${res.status}`);
  if (res.status === 204) return undefined; // e.g. transition POST has no body
  return res.json();
}

export type JiraSprint = {
  id: number;
  name: string;
  state: 'active' | 'future';
  startDate: string | null; // yyyy-mm-dd
  endDate: string | null;
};

function isoDay(v: string | undefined): string | null {
  return v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}

// Sprints for the New Worktree picker, zero-config: resolve the project's
// scrum boards, then each board's active+future sprints, deduped. Active
// sprints sort first so the dialog can default to "current sprint".
export async function getOpenSprints(cfg: JiraConfig, projectKey: string): Promise<JiraSprint[]> {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(projectKey)) {
    throw new AppError('VALIDATION', `invalid project key: ${projectKey}`);
  }
  const boards = (await jiraFetch(
    cfg,
    `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectKey)}&type=scrum&maxResults=10`,
  )) as { values?: { id: number }[] };
  const out = new Map<number, JiraSprint>();
  for (const board of (boards.values ?? []).slice(0, 5)) {
    try {
      const sprints = (await jiraFetch(
        cfg,
        `/rest/agile/1.0/board/${board.id}/sprint?state=active,future&maxResults=50`,
      )) as { values?: { id: number; name: string; state: string; startDate?: string; endDate?: string }[] };
      for (const s of sprints.values ?? []) {
        if (s.state !== 'active' && s.state !== 'future') continue;
        const prev = out.get(s.id);
        out.set(s.id, {
          id: s.id,
          name: s.name,
          state: s.state,
          // boards can report the same sprint with/without dates — keep any
          startDate: prev?.startDate ?? isoDay(s.startDate),
          endDate: prev?.endDate ?? isoDay(s.endDate),
        });
      }
    } catch {
      // kanban-ish boards 400 on the sprint endpoint — skip them
    }
  }
  return [...out.values()].sort((a, b) =>
    a.state === b.state ? a.name.localeCompare(b.name) : a.state === 'active' ? -1 : 1,
  );
}

// Open (non-done) tickets of one sprint, freshest first. Uses the Agile
// sprint endpoint rather than JQL `sprint = id`: the JQL form matches the
// sprint FIELD, which keeps history — tickets carried over to the next
// sprint would still show under the old one.
export async function getSprintIssues(cfg: JiraConfig, sprintId: number, onlyMine = false): Promise<JiraIssue[]> {
  if (!Number.isInteger(sprintId) || sprintId <= 0) {
    throw new AppError('VALIDATION', `invalid sprint id: ${sprintId}`);
  }
  // Team sprints hold every squad's tickets — onlyMine narrows to the caller.
  const jql = encodeURIComponent(
    `${onlyMine ? 'assignee = currentUser() AND ' : ''}statusCategory != Done ORDER BY updated DESC`,
  );
  const body = (await jiraFetch(
    cfg,
    `/rest/agile/1.0/sprint/${sprintId}/issue?jql=${jql}&fields=summary,status,assignee,priority,timetracking&maxResults=100`,
  )) as { issues?: { key: string; fields?: IssueFields }[] };
  return (body.issues ?? []).map((it) => toIssue(it.key, it.fields));
}

// The New Worktree dialog's ticket picker: the caller's open issues,
// freshest first. One JQL call, no caching — it's fetched on dialog open.
export async function getMyOpenIssues(cfg: JiraConfig): Promise<JiraIssue[]> {
  return searchIssues(cfg, 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC', 50);
}

async function searchIssues(cfg: JiraConfig, jql: string, maxResults: number): Promise<JiraIssue[]> {
  const body = (await jiraFetch(cfg, '/rest/api/3/search/jql', {
    method: 'POST',
    body: JSON.stringify({ jql, fields: ['summary', 'status', 'assignee', 'priority', 'timetracking'], maxResults }),
  })) as { issues?: { key: string; fields?: IssueFields }[] };
  return (body.issues ?? []).map((it) => toIssue(it.key, it.fields));
}

export type JiraTransition = {
  id: string;
  name: string;
  toStatus: string;
  toCategory: JiraIssue['category'];
};

type TransitionDto = {
  id?: string;
  name?: string;
  to?: { name?: string; statusCategory?: { key?: string } };
};

export async function getTransitions(cfg: JiraConfig, key: string): Promise<JiraTransition[]> {
  if (!KEY_PATTERN.test(key)) throw new AppError('VALIDATION', `invalid issue key: ${key}`);
  const body = (await jiraFetch(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`)) as {
    transitions?: TransitionDto[];
  };
  return (body.transitions ?? [])
    .filter((t) => t.id && t.name)
    .map((t) => {
      const catKey = t.to?.statusCategory?.key;
      return {
        id: t.id!,
        name: t.name!,
        toStatus: t.to?.name ?? t.name!,
        toCategory: catKey === 'done' ? 'done' as const : catKey === 'indeterminate' ? 'indeterminate' as const : 'new' as const,
      };
    });
}

// Executes the transition, then re-reads the issue so the caller (and our
// cache) reflect Jira's actual post-transition state rather than a guess.
export async function doTransition(cfg: JiraConfig, key: string, transitionId: string): Promise<JiraIssue> {
  if (!KEY_PATTERN.test(key)) throw new AppError('VALIDATION', `invalid issue key: ${key}`);
  if (!/^\d+$/.test(transitionId)) throw new AppError('VALIDATION', `invalid transition id: ${transitionId}`);
  await jiraFetch(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {
    method: 'POST',
    body: JSON.stringify({ transition: { id: transitionId } }),
  });
  const issue = await getIssue(cfg, key);
  cache.put(issue);
  return issue;
}

export async function getIssue(cfg: JiraConfig, key: string): Promise<JiraIssue> {
  if (!KEY_PATTERN.test(key)) throw new AppError('VALIDATION', `invalid issue key: ${key}`);
  const body = (await jiraFetch(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,assignee,priority,timetracking`)) as {
    key?: string;
    fields?: IssueFields;
  };
  return toIssue(body.key ?? key, body.fields);
}

export type BatchResult = { issues: Record<string, JiraIssue>; missing: string[] };

/** Batch lookup for dashboard rows. A key is `missing` only when Jira says so;
 *  one whose lookup failed is in neither list, and asked for again next time. */
export async function getIssues(cfg: JiraConfig, keys: string[]): Promise<BatchResult> {
  const { issues, missing, unknown } = cache.split(keys);
  if (unknown.length === 0) return { issues, missing };
  const failed = new Set<string>();
  const found = (issue: JiraIssue) => {
    cache.put(issue);
    issues[issue.key] = issue;
  };
  try {
    (await searchIssues(cfg, `key in (${unknown.join(',')})`, unknown.length)).forEach(found);
  } catch (err) {
    if (!(err instanceof JiraBadRequest)) throw err;
    // `key in (...)` 400s if ANY key is unknown to Jira (deleted ticket,
    // typo'd branch name). Fall back to per-issue fetches and skip misses.
    const settled = await Promise.allSettled(unknown.map((k) => getIssue(cfg, k)));
    settled.forEach((s, i) => {
      if (s.status === 'fulfilled') found(s.value);
      else if (!(s.reason instanceof AppError && s.reason.code === 'NOT_FOUND')) failed.add(unknown[i]!);
    });
  }
  for (const k of unknown) {
    if (issues[k] || failed.has(k)) continue;
    cache.putMissing(k);
    missing.push(k);
  }
  return { issues, missing };
}
