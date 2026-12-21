/** A named way to run a worktree of a repo (the header's Run menu): several can run at once, each in its own tab.
 * A repo's list order is its tab order; the first is the default (the header's main Run). */
export type RunCommand = { id: string; name: string; command: string; envFile?: string | null };

export type RepoConfig = {
  id: string;
  name: string;
  path: string;
  /** origin's URL — lets this repo be cloned onto another machine (a runner). */
  cloneUrl?: string | null;
  projectSubdir: string | null;
  startCommand: string;
  defaultPort: number;
  fixedPort?: boolean;
  openUrl?: string | null;
  /** Named run commands (startCommand mirrors the first). The first is the default. */
  runCommands?: RunCommand[];
  // Serves every worktree behind one origin: `host` for the main checkout,
  // `<worktree>.<host>` for the rest, all on `port`.
  devProxy?: { host: string; port: number; certFile?: string | null; keyFile?: string | null; upstreamTls?: boolean; allowLan?: boolean } | null;
};

export type WorktreeMeta = {
  repoId: string;
  ticketId: string;
  ticketProvider?: 'jira' | 'linear' | null;
  title: string;
  linkedFrom: string | null;
  linkedAt: string | null;
  port: number | null;
  env: Record<string, string>;
  lastStartedAt: string | null;
  workflowStatus?: WorkflowStatus | null;
  note?: string | null;
  order?: number | null;
  // per-worktree overrides; null/absent falls back to the repo config
  startCommand?: string | null;
  previewUrl?: string | null;
};

export type ProcInfo = {
  status: 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' | 'crashed';
  pid: number | null;
  startedAt: string | null;
  port: number | null;
  detectedUrl: string | null;
  exitCode: number | null;
  external?: boolean;
  // The dev-proxy URL for this worktree; preferred over detectedUrl, which
  // names the private port behind the proxy.
  proxyUrl?: string | null;
  // 'run': a run terminal exists for this worktree (the header Run's tab, /ws/run), even after it exited.
  tab?: 'run' | null;
  /** Which run command this is (and its name); absent from older servers = the default. */
  runId?: string;
  name?: string;
};

export type NodeModulesStatus =
  | { status: 'symlink'; source: string }
  | { status: 'directory' }
  | { status: 'missing' };

export type Worktree = {
  path: string;
  /**
   * Set when this worktree lives on a runner rather than this machine.
   *
   * Everything downstream must read it before calling a local API: the LOCAL
   * server has never heard of this path, so session lists, git status and
   * process control all have to come from (or be hidden for) the runner.
   */
  remote?: {
    runnerId: string;
    runnerName: string;
    /** wss://<runnerId>.<relay domain> — supplied by the server. */
    wsBase: string;
    /** The RUNNER's workspace id. */
    wsId: string;
  } | null;
  repoId: string | null;
  branch: string | null;
  head: string;
  prunable: boolean;
  tracked: boolean;
  meta: WorktreeMeta | null;
  process: ProcInfo;
  /** Every run started this server session (the default included), one per run command. */
  runs?: ProcInfo[];
  nodeModules?: NodeModulesStatus;
  claudeStatus?: 'idle' | 'working' | 'waiting';
  /** per-session status, keyed by session id (multi-session worktrees) */
  claudeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>;
  codexStatus?: 'idle' | 'working' | 'waiting';
  codexStatusById?: Record<string, 'idle' | 'working' | 'waiting'>;
  opencodeStatusById?: Record<string, 'idle' | 'working' | 'waiting'>;
  piStatusById?: Record<string, 'idle' | 'working' | 'waiting'>;
  hasClaudeSession?: boolean;
  hasCodexSession?: boolean;
  hasShellSession?: boolean;
  shellSessions?: string[];
  claudeSessions?: string[];
  /** Claude tab ids parked by the server (listed in claudeSessions too). */
  parkedClaudeSessions?: string[];
  codexSessions?: string[];
  opencodeSessions?: string[];
  opencodeStatus?: 'idle' | 'working' | 'waiting';
  hasOpencodeSession?: boolean;
  piSessions?: string[];
  piStatus?: 'idle' | 'working' | 'waiting';
  hasPiSession?: boolean;
  diffStats?: { additions: number; deletions: number; files: number } | null;
  activitySeconds?: number;
};

export type ApiError = {
  error: { code: string; message: string; details?: unknown };
};

export type Workspace = {
  id: string;
  name: string;
  color: string;
  icon: string;
  defaultPortBase: number;
  logDir: string | null;
  /**
   * Where new worktrees go. Null = beside each repo (`<repo>.worktrees`); a path
   * = everything under one root, `<root>/<repoId>`.
   *
   * Only affects worktrees created after it changes — git records a worktree by
   * absolute path, so existing ones stay where they are.
   */
};

export type WorkflowStatus =
  | 'todo'
  | 'in_progress'
  | 'ready_for_qa'
  | 'retest_failed'
  | 'verified'
  | 'done';

export type MergeRequest = {
  number: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  webUrl: string;
  pipeline: 'success' | 'failed' | 'running' | 'pending' | 'canceled' | null;
  approvals: { given: number; required: number } | null;
  sourceBranch: string;
  targetBranch?: string | null;
  updatedAt: string;
  author?: string | null;
  createdAt?: string | null;
  mergedAt?: string | null;
  provider?: 'gitlab' | 'github';
};

/** A provider review enriched with the workspace repository it belongs to. */
export type CodeReview = MergeRequest & {
  repoId: string;
  repoName: string;
};

export type CodeReviewCounts = { open: number; merged: number; closed: number };

export type CodeReviewRepository = {
  repoId: string;
  repoName: string;
  provider?: 'gitlab' | 'github';
  status: 'ok' | 'needsAuth' | 'unsupported' | 'error';
  error?: string;
  counts?: CodeReviewCounts;
};

/** A review conversation: the description plus every human comment on it. */
export type ReviewComment = {
  id: string;
  author: string | null;
  body: string;
  createdAt: string;
  path: string | null;
  line: number | null;
  /** Which side of the diff `line` counts on — a deletion anchors on 'old'. */
  side: 'new' | 'old';
  kind: 'comment' | 'approved' | 'changes-requested';
  webUrl: string | null;
};

export type ReviewDiscussion = {
  description: string | null;
  comments: ReviewComment[];
  /** Present when the review still has a diff to pin new comments to. */
  anchor: { headSha: string; baseSha: string | null; startSha: string | null } | null;
};

/** One commit on a review, subject only. */
export type ReviewCommit = {
  sha: string;
  shortSha: string;
  title: string;
  author: string | null;
  createdAt: string;
  webUrl: string | null;
};

export type MergeRequestChange = {
  path: string;
  oldPath?: string;
  status: 'A' | 'M' | 'D' | 'R';
  diff: string;
  truncated?: boolean;
};

export type ReviewChanges = {
  files: MergeRequestChange[];
  truncated: boolean;
  total: number | null;
};

/** Which agent a usage figure came from. */
export type UsageAgent = 'claude' | 'codex';
/** Agents whose limits Strado can read: the cost agents plus Antigravity (`agy usage`). */
export type QuotaAgent = UsageAgent | 'antigravity';

export type UsageAgentTotals = { cost: number; tokens: number };

export type UsageDayPoint = { date: string; claude: UsageAgentTotals; codex: UsageAgentTotals };

export type UsageModelRow = {
  id: string;
  agent: UsageAgent;
  cost: number;
  tokens: number;
  /** Percent of total cost, or of total tokens when nothing has a price. */
  share: number;
  /** False when the price table has no row for the model: cost reads 0. */
  priced: boolean;
};

/** Cost rolled up per worktree; `path` is null on the Unattributed row. */
export type UsageWorktreeRow = { label: string; path: string | null; cost: number; tokens: number };

export type UsageTotals = {
  cost: number;
  tokens: number;
  cachedInput: number;
  uncachedInput: number;
  cacheWrite: number;
  output: number;
  cacheSavings: number;
  cacheSavingsMultiple: number;
};

/** Which rate table priced a summary, shown beside the cost figures. */
export type UsagePricing = {
  source: 'litellm' | 'builtin';
  /** ISO timestamp of the catalog fetch; null for the built-in table. */
  fetchedAt: string | null;
};

export type UsageSummary = {
  range: { from: string; to: string };
  pricing: UsagePricing;
  totals: UsageTotals;
  byAgent: Record<UsageAgent, UsageAgentTotals>;
  series: UsageDayPoint[];
  models: UsageModelRow[];
  worktrees: UsageWorktreeRow[];
  skipped: number;
  bytesRead: number;
};

export type UsageQuotaWindow = { label: string; usedPercent: number; resetsAt: number | null };

export type UsageAccount = {
  agent: QuotaAgent;
  /** When the figures were measured; Codex reports only while a session runs. */
  measuredAt: number | null;
  accountLabel: string;
  plan: string | null;
  credentialSource: string;
  windows: UsageQuotaWindow[];
  /** 'unavailable' means no vendor numbers — never show an estimate as a limit. */
  quotaStatus: 'official' | 'unavailable';
};

export type MachineSample = {
  cpuPercent: number;
  cpuCount: number;
  memUsedBytes: number;
  memTotalBytes: number;
  diskUsedBytes: number | null;
  diskTotalBytes: number | null;
  loadAvg: number[];
  uptimeSec: number;
};

// Settings → Sessions: every pty the daemon holds, machine-wide, with the
// CPU/memory of the process tree under it (GET /api/sessions/metrics).
export type SessionMetric = {
  /** TerminalManager key; what DELETE /api/sessions/:key takes. */
  key: string;
  path: string;
  mode: 'claude' | 'shell' | 'codex' | 'opencode' | 'pi';
  id: string;
  pid: number | null;
  cpu: number;
  rssBytes: number;
  processes: number;
};
export type AppProcMetric = { pid: number; cpu: number; rssBytes: number };
export type LanguageServerMetric = {
  id: LspServerId; lang: string; worktreePath: string; pid: number;
  cpu: number; rssBytes: number; processes: number; startedAt: string; lastUsedAt: string;
};
export type SessionMetrics = {
  sampledAt: number;
  app: {
    server: AppProcMetric;
    daemon: AppProcMetric | null;
    /** Each running language server (Files tab), its process tree; absent from an older server. */
    languageServers?: LanguageServerMetric[];
  };
  sessions: SessionMetric[];
  /** process tree of each pid asked for with ?pids= (worktree dev servers) */
  processes?: Array<{ pid: number; cpu: number; rssBytes: number; processes: number }>;
};

// "Add a host over SSH" — mirrors packages/server/src/services/sshSetup/types.ts.
// The dialog sends only a destination, a name and yes/no answers; the server
// job builds every command.
export type SshSetupStepId = 'connect' | 'check' | 'install' | 'pair' | 'service' | 'podman' | 'online';
export const SSH_SETUP_STEPS: { id: SshSetupStepId; label: string }[] = [
  { id: 'connect', label: 'Connect' },
  { id: 'check', label: 'Check machine' },
  { id: 'install', label: 'Install' },
  { id: 'pair', label: 'Pair' },
  { id: 'service', label: 'Service' },
  { id: 'podman', label: 'Podman' },
  { id: 'online', label: 'Online' },
];
export type SshSetupQuestion = {
  id: string;
  kind: 'repair-other-account' | 'overwrite-install' | 'linger' | 'podman';
  message: string;
  /** The exact command a yes runs in the terminal. */
  command?: string;
};
export type SshSetupProgress =
  | { step: SshSetupStepId; detail?: string }
  | { question: SshSetupQuestion }
  | { terminal: { key: string } };
export type SshSetupResult = { runnerId: string; name: string; sandboxes: boolean; warnings: string[] };
export const SSH_SETUP_TERMINAL_PATH = '/ws/ssh-setup-terminal';

// Host connections — mirrors packages/server/src/services/connections/types.ts.
// connected only ever comes from a real check on the runner; never a token.
export type ConnectionAgent = 'claude' | 'codex' | 'opencode' | 'pi';
export const CONNECTION_AGENTS: ConnectionAgent[] = ['claude', 'codex', 'opencode', 'pi'];
export type ConnectionState = 'connected' | 'not-connected' | 'failed' | 'unknown';
export type AgentConnection = {
  agent: ConnectionAgent;
  state: ConnectionState;
  /** One fixed-string line for the row. Never a secret. */
  detail: string | null;
  /** ms epoch of the check that produced state; null if never checked. */
  checkedAt: number | null;
  /** Pi/OpenCode: a provider login only an interactive terminal can do here. */
  needsTerminal?: boolean;
};
export type DeviceLoginPrompt = { url: string; code: string; expiresAt: number };
export type ConnectPhase = 'opening-browser' | 'waiting-approval' | 'saving' | 'syncing' | 'checking';
export type ConnectQuestion = {
  id: string;
  kind: 'pin';
  runnerFingerprint: string;
  laptopFingerprint: string;
  /** Set when the runner's key changed: the one this laptop trusted before. */
  previousFingerprint?: string;
};
export type ConnectProgress = { phase: ConnectPhase } | { device: DeviceLoginPrompt } | { question: ConnectQuestion };
export type ConnectResult = { connection: AgentConnection };
export type HostInfo = {
  runnerId: string;
  ssh: { target: string; port: number | null; addedAt: number; lastInstallVersion: string | null } | null;
  /** The runner's box-key fingerprint as pinned on this laptop, null if never synced. */
  pinnedRunnerFingerprint: string | null;
  laptopFingerprint: string;
};

// Host Sandboxes and Logs tabs — mirrors packages/server/src/services/hostTabs/types.ts.
// Never an env value: only these fields leave the runner; log text is redacted there.
export type SandboxAction = 'restart' | 'stop' | 'start' | 'rebuild' | 'remove';
export type SandboxRow = {
  /** Container identity (strado-sbx-<slug>), the key for actions. */
  slug: string;
  /** null for a container with no label of ours (shown, never actionable). */
  worktreePath: string | null;
  repoName: string | null;
  worktreeName: string | null;
  status: 'running' | 'stopped' | 'creating' | 'unknown';
  image: string;
  /** ms epoch. */
  createdAt: number;
  startedAt: number | null;
  cpuPercent: number | null;
  memBytes: number | null;
  memLimitBytes: number | null;
  /** Agents whose login changed on the runner after this container was made. */
  staleLogins: ('claude' | 'codex' | 'opencode' | 'pi')[];
};
export type SandboxList = { sandboxes: SandboxRow[]; runtime: 'podman' | 'docker' | null };
export type LogLine = { ts: number; level: 'info' | 'warn' | 'error' | 'debug'; text: string };
export type LogQuery = { lines?: number; grep?: string; since?: number };
export type LogPage = { lines: LogLine[]; source: 'journal' | 'file' | 'none'; nextSince: number | null };

// Files tab — mirrors packages/server/src/services/files/types.ts. Every path
// is relative to the worktree root, uses '/', and never leaves it.
export type FileChange = 'M' | 'A' | 'D' | 'R' | '?';
export type FileTreeEntry = {
  name: string;
  /** Relative to the worktree root, e.g. "src/app.ts". */
  path: string;
  kind: 'dir' | 'file';
  size?: number;
  /** Files: its own change. Dirs: set when anything under it changed. */
  change?: FileChange;
  /** Matched by .gitignore (only listed when ignored files were asked for). */
  ignored?: boolean;
};
export type FileTreePage = { dir: string; entries: FileTreeEntry[]; truncated: boolean };
export type FileList = { files: string[]; truncated: boolean };
export type FileContent = {
  path: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  text?: string;
  /** A CodeMirror language hint, e.g. "typescript"; null = plain. */
  language: string | null;
  change?: FileChange;
  /** Set with `text`: an opaque token for the bytes read; a write sends it back. */
  version?: string;
  /** Not valid UTF-8: `text` was decoded lossily, so it is read-only (a save would change bytes). */
  notUtf8?: true;
};
/** The Files tab's one write: replace an existing text file (mirrors server/src/services/files/types.ts). */
export type FileWriteBody = { path: string; text: string; baseVersion: string; force?: boolean };
export type FileWriteResult = { path: string; version: string; size: number };
/** The Files tab's create: a new file (and its missing folders); 409 CONFLICT when anything is there. */
export type FileCreateBody = { path: string; text?: string };
/** 1-based lines in the current file where it differs from HEAD. */
export type FileMarks = {
  path: string;
  added: [number, number][];
  modified: [number, number][];
  /** Lines AFTER which something was deleted (0 = before the first line). */
  deletedAfter: number[];
};
/** Who last changed each line (mirrors server/src/services/files/types.ts). */
export type BlameCommit = { hash: string; author: string; authorMail: string; time: number; summary: string; message: string; you: boolean };
/** lines[i] = the commit behind line i + 1, or null (uncommitted). */
export type FileBlame = { path: string; lines: (string | null)[]; commits: Record<string, BlameCommit> };
export const FILES_LIMITS = { treeEntries: 2000, listFiles: 50_000, readBytes: 1024 * 1024 } as const;
export type FileAskContext = { worktreePath: string; path: string; from: number; to: number; snippet: string };

// Code navigation in the Files tab — mirrors packages/server/src/services/lsp/types.ts.
// Lines and columns are 1-based; paths are relative to the worktree.
export type LspServerId =
  | 'typescript' | 'pyright' | 'gopls' | 'rust-analyzer' | 'clangd'
  | 'jdtls' | 'solargraph' | 'lua' | 'zls' | 'omnisharp' | 'texlab';
export type NavHit = { path: string; line: number; col: number; endLine?: number; endCol?: number; preview: string };
/** Why an answer came from search instead of a language server. */
export type NavFallback = 'no-server' | 'not-installed' | 'disabled' | 'starting' | 'failed' | 'timeout';
/** exact: found by following the import (server-side), so a single hit is jumped to. */
export type NavAnswer = { source: 'lsp' | 'search'; server?: LspServerId; fallback?: NavFallback; hits: NavHit[]; exact?: true };
export type HoverAnswer = { server: LspServerId; markdown: string } | null;
export type OutlineSymbol = { name: string; kind: string; line: number; col: number; children?: OutlineSymbol[] };
export type OutlineAnswer = { server: LspServerId; symbols: OutlineSymbol[] } | { server: null; symbols: [] };
export type SearchQuery = { q: string; word?: boolean; case?: boolean; regex?: boolean; glob?: string };
export type SearchAnswer = { hits: NavHit[]; truncated: boolean; engine: 'rg' | 'git-grep' };

// Settings › Files › Language servers (this machine) — mirrors LspServerStatus in server/src/services/lsp/types.ts.
export type LspInstall = { command: string; os?: 'darwin' | 'linux'; needs?: string };
export type LspServerStatus = {
  id: LspServerId;
  lang: string;
  enabled: boolean;
  installed: boolean;
  binary?: string;
  /** Install commands for this machine's OS; `available` = its `needs` tool is present. */
  install: (LspInstall & { available: boolean })[];
  running: { worktreePath: string; pid: number; rssBytes: number | null; startedAt: string; lastUsedAt: string }[];
  /** Why it last failed to start or answer (cleared by a Stop or a good start). */
  lastError?: string;
};

// "Open in editor" (replaces the embedded VS Code) — mirrors server/src/services/editors/types.ts.
export type EditorId =
  | 'vscode' | 'vscode-insiders' | 'cursor' | 'windsurf' | 'antigravity' | 'zed' | 'sublime'
  | 'webstorm' | 'idea' | 'pycharm' | 'goland' | 'xcode' | 'system';
export type EditorStatus = { id: EditorId; label: string; available: boolean; lines: boolean };
/** preferred: the person's choice; null = first available, then 'system'. */
export type EditorsAnswer = { editors: EditorStatus[]; preferred: EditorId | null };
/** path omitted = open the worktree folder; line/col 1-based. */
export type OpenInEditorBody = { worktreePath: string; path?: string; line?: number; col?: number; editor?: EditorId };

// Focus Jarvis: each Focus's chat, run by the person's own agent CLI with
// Strado's actions as its tools. Mirrors server/src/services/jarvisChat/types.ts.
export type JarvisAgent = 'claude' | 'codex' | 'opencode' | 'pi';
export type JarvisCardKind = 'claude' | 'codex' | 'opencode' | 'pi' | 'shell' | 'run' | 'browser';
/** A tab Jarvis opened: `tab` is its session name ("claude-1"), `worktree` the worktree's name as
 * Jarvis says it, `worktreePath` its exact path (what wakes and the chat match on; older cards lack it). */
export type TabCardRef = { kind: JarvisCardKind; worktree: string; worktreePath?: string; tab: string; label?: string; url?: string };
export type ApprovalState = 'pending' | 'approved' | 'declined' | 'superseded';
export type TurnState = 'running' | 'done' | 'interrupted' | 'failed' | 'stopped';
export type ChatEntry =
  | { id: string; at: string; type: 'user'; text: string; windowId: string }
  | { id: string; at: string; type: 'jarvis'; turnId: string; text: string; done: boolean }
  | {
      id: string; at: string; type: 'action'; turnId: string; action: string; summary: string; ok: boolean; error?: string; card?: TabCardRef;
      /** 'running' while the step runs; absent once done. */
      state?: 'running';
      /** What the step gave back, capped; shown when its line is opened. */
      detail?: string;
    }
  | { id: string; at: string; type: 'approval'; turnId: string; action: string; args: Record<string, unknown>; summary: string; danger?: string; state: ApprovalState; result?: string }
  | { id: string; at: string; type: 'event'; text: string }
  | { id: string; at: string; type: 'turn'; turnId: string; state: TurnState; wake?: boolean; error?: string; fix?: string }
  | { id: string; at: string; type: 'agent'; agent: JarvisAgent };
export type JarvisEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type JarvisMeta = {
  focusId: string; agent: JarvisAgent; sessionId: string | null; lastActiveAt: string | null; pendingApprovals: number; running: boolean;
  /** An alias ("opus") or a full model id; null is the agent's default. Applies from the next turn. */
  model: string | null;
  /** null is the agent's default. Applies from the next turn. */
  effort: JarvisEffort | null;
};
/** A change to how Jarvis runs; a field left out stays as it is, null resets it. */
/** `agent`: switch the CLI (a fresh session), with `model` as picked for it. */
export type JarvisSettings = { agent?: JarvisAgent; model?: string | null; effort?: JarvisEffort | null };
export const JARVIS_MESSAGE_MAX = 16 * 1024;
/** The ui command a Focus Jarvis turn sends this window: one action, in model args. */
export const JARVIS_UI_OP = 'jarvis.action';
/** `scope`: the Focus's member worktree paths; a step outside them is refused. `focusId`: the
 * turn's Focus, which may not be the one the window shows (a wake, a late reply). */
export type JarvisUiActionArgs = {
  action: string; args: Record<string, unknown>; scope: string[]; focusId: string;
  /** Set by the server only ("this"/"it" → the chat's newest fitting card): the action
   * acts on exactly the tab at target.worktreePath named target.tab, never a lookup. */
  target?: TabCardRef;
};
/** The ack's `result` for JARVIS_UI_OP. `askId`: agent.ask's intercom message id. */
export type JarvisUiActionResult = { ok: boolean; text: string; card?: TabCardRef; askId?: string };
