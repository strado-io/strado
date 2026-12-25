// Jarvis parser: a `$ command` line → Plan, and the step builders and name
// lookup model.ts shares to turn a model's answer into the same Steps. Pure
// (no I/O, no clock), so the palette can re-run it on every keystroke.
import { sameRef, withSafety } from './safety';
import type {
  ActionArgs, ActionId, AgentMode, Chip, ParseContext, ParseInput, Place, Plan, PlanSource, Risk, Step, StepOf,
  TabInfo, TabMode, TabRef, Target, Where,
} from './types';
import { SETTINGS, type AppPage } from './types';
import { AGENT_MODES } from '../../hooks/agentTabStatus';

const PAGE_LABEL: Record<AppPage, string> = { home: 'home', reviews: 'Code reviews', usage: 'Usage' };

export const OPEN_MODES: (AgentMode | 'shell')[] = ['shell', ...AGENT_MODES];
export const isAgentMode = (m: TabMode): m is AgentMode => (AGENT_MODES as string[]).includes(m);

// ---------- step construction ----------

type Meta = { risk: Risk; where: Where; undoable: boolean };

export function mk<A extends ActionId>(action: A, args: ActionArgs[A], target: Target, meta: Meta, chips: Chip[], ctx: ParseContext): Step {
  return withSafety({ action, args, target, ...meta, needsConfirm: false, chips } as StepOf<A> as Step, ctx);
}

// ---------- tabs and names ----------

const infoOf = (ctx: ParseContext, ref: TabRef): TabInfo | undefined => ctx.tabs.find((t) => sameRef(t, ref));
/** A TabInfo as a bare ref, keeping the execution id that pins it. */
export const refOnly = (t: TabRef): TabRef =>
  ({ worktreePath: t.worktreePath, mode: t.mode, sessionId: t.sessionId, ...(t.executionId ? { executionId: t.executionId } : {}) });
const tabTarget = (ref: TabRef): Target => ({ kind: 'tab', ref: refOnly(ref) });
/** Focus and "last acted on" come from the hub without an execution id; the
 * strip's entry for the same slot has it, so a deictic target pins it too. */
export const tabTargetIn = (ctx: ParseContext, ref: TabRef): Target => tabTarget(infoOf(ctx, ref) ?? ref);

/** How a tab reads in a row: alias, else the agent id's local part, else mode-N. */
function nameOf(ctx: ParseContext, ref: TabRef): string {
  const t = infoOf(ctx, ref);
  if (t?.alias) return t.alias;
  if (t?.agentId) return t.agentId.split('@')[0]!;
  return `${ref.mode}-${ref.sessionId}`;
}
function targetName(ctx: ParseContext, t: Target): string {
  if (t.kind === 'tab') return nameOf(ctx, t.ref);
  if (t.kind === 'step') return 'the new tab';
  return 'the focus';
}

export const focusedTarget = (ctx: ParseContext): Target => (ctx.focused ? tabTargetIn(ctx, ctx.focused) : { kind: 'none' });
export const here = (ctx: ParseContext): string | null => ctx.currentWorktree ?? ctx.focused?.worktreePath ?? null;
const inWorktree = (ctx: ParseContext, path: string | null) => ctx.tabs.filter((t) => t.worktreePath === path);

export type Resolved =
  | { kind: 'ok'; target: Target }
  | { kind: 'ambiguous'; options: TabRef[]; what: string }
  | { kind: 'none'; message: string };

const MODE_WORD: Record<string, TabMode> = { claude: 'claude', codex: 'codex', opencode: 'opencode', pi: 'pi', antigravity: 'antigravity', agy: 'antigravity', shell: 'shell', terminal: 'shell', browser: 'browser' };

const AGENT_KIND: Record<string, TabMode | 'agent'> = { claude: 'claude', codex: 'codex', opencode: 'opencode', pi: 'pi', antigravity: 'antigravity', agy: 'antigravity', agent: 'agent' };

const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path;

/** Context names arrive unique from the app (jarvisContext): the plain name,
 * or "<repo>/<name>" where several worktrees share it. Taken as given. */
const contextName = (w: ParseContext['worktrees'][number]): string => w.name || baseName(w.path);
export const worktreeLabel = (ctx: ParseContext, path: string): string => {
  const w = ctx.worktrees.find((x) => x.path === path);
  return w ? contextName(w) : baseName(path);
};

export type WorktreeFound = { kind: 'ok'; path: string } | { kind: 'ambiguous'; paths: string[] } | { kind: 'none' };
/** A worktree by name: its unique context name; else its plain name, branch,
 * ticket or directory when only one worktree has it; else a repo name when
 * that repo has exactly one worktree. Several matches are never guessed. */
export function findWorktree(ctx: ParseContext, name: string): WorktreeFound {
  const n = name.trim().replace(/^#/, '').toLowerCase();
  if (!n) return { kind: 'none' };
  const exact = ctx.worktrees.find((w) => contextName(w).toLowerCase() === n);
  if (exact) return { kind: 'ok', path: exact.path };
  const pick = (list: ParseContext['worktrees']): WorktreeFound | null =>
    list.length === 1 ? { kind: 'ok', path: list[0]!.path } : list.length > 1 ? { kind: 'ambiguous', paths: list.map((w) => w.path) } : null;
  return pick(ctx.worktrees.filter((w) => [w.name, w.branch, w.ticketKey, baseName(w.path)].some((v) => v?.toLowerCase() === n)))
    ?? pick(ctx.worktrees.filter((w) => w.repoName?.toLowerCase() === n))
    ?? { kind: 'none' };
}

/** "wt/name": the context seen from that worktree (its focus and "it" only
 * if they are there), or null when `phrase` has no known worktree prefix. */
function scoped(phrase: string, ctx: ParseContext): { ctx: ParseContext; rest: string; path: string } | null {
  // The longest prefix that names one worktree: names may hold spaces and a
  // slash of their own ("Strado Website/main/claude-1").
  const p = phrase.trim();
  for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1)) {
    const rest = p.slice(i + 1).trim();
    const found = rest ? findWorktree(ctx, p.slice(0, i)) : null;
    if (found?.kind !== 'ok') continue;
    const path = found.path;
    const inside = (r: TabRef | null) => (r && r.worktreePath === path ? r : null);
    return { ctx: { ...ctx, currentWorktree: path, focused: inside(ctx.focused), lastActedOn: inside(ctx.lastActedOn) }, rest, path };
  }
  return null;
}

/** A bare kind ("claude", "the agent", "shell") picks among this worktree's
 * tabs only: the focused one if it is that kind, else the only one, else the
 * one last acted on, else a pick list. Another worktree needs "wt/name". */
function byKind<T extends TabRef>(pool: T[], ctx: ParseContext, what: string): { kind: 'ok'; hit: T } | { kind: 'ambiguous'; options: T[] } | { kind: 'none'; message: string } {
  const f = ctx.focused ? pool.find((t) => sameRef(t, ctx.focused!)) : undefined;
  if (f) return { kind: 'ok', hit: f };
  if (pool.length === 1) return { kind: 'ok', hit: pool[0]! };
  const l = ctx.lastActedOn ? pool.find((t) => sameRef(t, ctx.lastActedOn!)) : undefined;
  if (l) return { kind: 'ok', hit: l };
  if (pool.length > 1) return { kind: 'ambiguous', options: pool };
  return { kind: 'none', message: `No ${what} in this worktree` };
}
const kindMatch = (word: string): ((t: { mode: TabMode }) => boolean) | null => {
  const k = AGENT_KIND[word] ?? MODE_WORD[word];
  if (!k) return null;
  return k === 'agent' ? (t) => isAgentMode(t.mode) : (t) => t.mode === k;
};

export type AgentResolved = { kind: 'ok'; agentId: string } | { kind: 'ambiguous'; agentIds: string[]; what: string } | { kind: 'none'; message: string };

/** An agent named in a message: "this", an agent id or alias (anywhere), a
 * bare kind ("claude", "agent": see byKind), a local name ("claude-1": this
 * worktree only), or "wt/name" for another worktree. */
export function resolveAgent(name: string, ctx: ParseContext): AgentResolved {
  const raw = name.trim().replace(/^@/, '');
  const n = raw.toLowerCase().replace(/^the\s+/, '');
  const cur = here(ctx);
  const agents = ctx.peers.filter((p) => isAgentMode(p.mode));
  // A mention chip carries the exact id: no lookup, no worktree scoping.
  const chip = /^\{([^{}\s]+)\}$/.exec(raw);
  if (chip) {
    const id = chip[1]!;
    const peer = ctx.peers.find((p) => p.agentId === id);
    if (!peer) return { kind: 'none', message: `${id.split('@')[0]} is offline` };
    return isAgentMode(peer.mode) ? { kind: 'ok', agentId: id } : { kind: 'none', message: `${agentName(ctx, id)} is not an agent` };
  }
  if (n === 'this' || n === 'here') {
    const id = ctx.focused && isAgentMode(ctx.focused.mode) ? infoOf(ctx, ctx.focused)?.agentId : null;
    return id ? { kind: 'ok', agentId: id } : { kind: 'none', message: 'The focused tab is not an agent' };
  }
  const sc = scoped(raw, ctx);
  if (sc) {
    const r = resolveAgent(sc.rest, sc.ctx);
    const inWt = (id: string) => agents.some((p) => p.agentId === id && p.worktreePath === sc.path);
    if (r.kind === 'ok') return inWt(r.agentId) ? r : { kind: 'none', message: `No agent "${raw}"` };
    if (r.kind === 'ambiguous') return { ...r, agentIds: r.agentIds.filter(inWt) };
    return r;
  }
  const one = (ids: string[], what: string): AgentResolved | null =>
    ids.length === 1 ? { kind: 'ok', agentId: ids[0]! } : ids.length > 1 ? { kind: 'ambiguous', agentIds: ids, what } : null;
  const named = agents.filter((p) => p.agentId.toLowerCase() === n || p.alias?.toLowerCase() === n);
  const mine = named.filter((p) => p.worktreePath === cur);
  const byName = one((mine.length > 0 ? mine : named).map((p) => p.agentId), raw);
  if (byName) return byName;
  const match = AGENT_KIND[n] ? kindMatch(n) : null;
  if (match) {
    // Tabs carry the focus; peers cover an agent with no tab in this strip.
    const tabs = inWorktree(ctx, cur).filter((t) => match(t) && t.agentId);
    if (tabs.length > 0) {
      const r = byKind(tabs, ctx, n);
      return r.kind === 'ok' ? { kind: 'ok', agentId: r.hit.agentId! } : r.kind === 'ambiguous' ? { kind: 'ambiguous', agentIds: r.options.map((t) => t.agentId!), what: n } : r;
    }
    return one(agents.filter((p) => p.worktreePath === cur && match(p)).map((p) => p.agentId), n) ?? { kind: 'none', message: `No ${n} in this worktree` };
  }
  const here_ = agents.filter((p) => p.worktreePath === cur);
  const local = (id: string) => id.split('@')[0]!.toLowerCase();
  return one(here_.filter((p) => local(p.agentId) === n).map((p) => p.agentId), raw)
    ?? one(here_.filter((p) => local(p.agentId).startsWith(n) || !!p.alias?.toLowerCase().startsWith(n)).map((p) => p.agentId), raw)
    ?? { kind: 'none', message: `No agent "${raw}" in this worktree` };
}

/** A phrase naming a tab. */
export function resolveTarget(phrase: string, ctx: ParseContext): Resolved {
  // A mention chip names the exact agent: its tab, or nothing.
  const chip = /^@?\{([^{}\s]+)\}$/.exec(phrase.trim());
  if (chip) {
    const t = ctx.tabs.find((x) => x.agentId === chip[1]);
    return t ? { kind: 'ok', target: tabTarget(t) } : { kind: 'none', message: `${chip[1]!.split('@')[0]} has no tab here` };
  }
  phrase = phrase.trim().replace(/^@(?=\S)/, '');
  const p = phrase.trim().toLowerCase().replace(/^the\s+/, '').replace(/\s+tab$/, '');
  if ((p === 'it' || p === 'that') && ctx.lastActedOn && infoOf(ctx, ctx.lastActedOn)) return { kind: 'ok', target: tabTargetIn(ctx, ctx.lastActedOn) };
  if (p === 'it' || p === 'that' || p === 'this' || p === 'here') {
    return ctx.focused ? { kind: 'ok', target: tabTargetIn(ctx, ctx.focused) } : { kind: 'none', message: 'Nothing is focused' };
  }
  const sc = scoped(phrase, ctx);
  if (sc) {
    const r = resolveTarget(sc.rest, sc.ctx);
    const inWt = (t: TabRef) => t.worktreePath === sc.path;
    if (r.kind === 'ok') return r.target.kind === 'tab' && inWt(r.target.ref) ? r : { kind: 'none', message: `No tab "${phrase.trim()}"` };
    if (r.kind === 'ambiguous') return { ...r, options: r.options.filter(inWt) };
    return r;
  }
  const cur = here(ctx);
  // Names other than an alias or a full agent id mean this worktree's tab.
  const pick = (list: TabInfo[], what: string, anywhere = false): Resolved => {
    const local = list.filter((t) => t.worktreePath === cur);
    const pool = local.length > 0 || !anywhere ? local : list;
    if (pool.length === 1) return { kind: 'ok', target: tabTarget(pool[0]!) };
    if (pool.length > 1) return { kind: 'ambiguous', options: pool.map(refOnly), what };
    return { kind: 'none', message: `No tab "${phrase.trim()}"` };
  };
  const numbered = /^(claude|codex|opencode|pi|antigravity|agy|shell|terminal|browser)[\s-]?(\d+)$/.exec(p);
  if (numbered) {
    const mode = MODE_WORD[numbered[1]!]!;
    return pick(ctx.tabs.filter((t) => t.mode === mode && t.sessionId === numbered[2]), phrase.trim());
  }
  const byId = ctx.tabs.filter((t) => t.agentId?.toLowerCase() === p);
  if (byId.length > 0) return pick(byId, phrase.trim(), true);
  const byAlias = ctx.tabs.filter((t) => t.alias?.toLowerCase() === p);
  if (byAlias.length > 0) return pick(byAlias, phrase.trim(), true);
  const kind = kindMatch(p);
  if (kind) {
    const r = byKind(inWorktree(ctx, cur).filter(kind), ctx, p);
    return r.kind === 'ok' ? { kind: 'ok', target: tabTarget(r.hit) } : r.kind === 'ambiguous' ? { kind: 'ambiguous', options: r.options.map(refOnly), what: p } : r;
  }
  const byLabel = ctx.tabs.filter((t) => t.label.toLowerCase() === p);
  if (byLabel.length > 0) return pick(byLabel, phrase.trim());
  return { kind: 'none', message: `No tab "${phrase.trim()}"` };
}

// ---------- chips and summaries ----------

const placeLabel = (ctx: ParseContext, p: Place): string =>
  p.split === 'tab' ? 'as a tab' : `${p.split === 'right' ? 'right of' : 'below'} ${targetName(ctx, p.anchor)}`;

export const placeChip = (ctx: ParseContext, p: Place): Chip => ({ label: placeLabel(ctx, p) });
export const targetChip = (ctx: ParseContext, target: Target, label: (name: string) => string): Chip => ({ label: label(targetName(ctx, target)) });

function summarize(ctx: ParseContext, s: Step): string {
  const name = targetName(ctx, s.target);
  switch (s.action) {
    case 'tab.open': {
      const { mode, place, command, prompt } = s.args;
      return [`Open ${mode}${place ? ` ${placeLabel(ctx, place)}` : ''}`, command ? `run ${command}` : null, prompt ? `ask "${prompt}"` : null].filter(Boolean).join(', ');
    }
    case 'tab.close': return `Close ${name}`;
    case 'tab.focus': return `Focus ${name}`;
    case 'tab.interrupt': return `Interrupt ${name}`;
    case 'tab.rename': return s.args.name ? `Rename ${name} to "${s.args.name}"` : `Reset the name of ${name}`;
    case 'tab.place': return `Move ${name} ${placeLabel(ctx, s.args.place)}`;
    case 'shell.run': return `Run ${s.args.command} in ${name}`;
    case 'browser.open': return `Open ${s.args.url}${s.args.place && s.args.place.split !== 'tab' ? ` ${placeLabel(ctx, s.args.place)}` : ''}`;
    case 'agent.message': return `Ask ${agentName(ctx, s.args.agentId)}: ${s.args.text}`;
    case 'nav.worktree': return `Go to ${worktreeLabel(ctx, s.args.path)}`;
    case 'nav.focus': return `Go to Focus ${ctx.focuses.find((f) => f.id === s.args.focusId)?.name ?? s.args.focusId}`;
    case 'nav.workspace': return `Switch to workspace ${ctx.workspaces?.find((w) => w.id === s.args.wsId)?.name ?? s.args.wsId}`;
    case 'nav.repo': return `Go to repo ${ctx.repos?.find((r) => r.path === s.args.repoPath)?.name ?? s.args.repoPath}`;
    // It runs the worktree's configured dev command, not necessarily this one.
    case 'server.start': { const r = runLabel(ctx, s.args.worktreePath, s.args.run); return r ? `Start ${r}` : 'Start dev server'; }
    case 'server.stop': { const r = runLabel(ctx, s.args.worktreePath, s.args.run); return r ? `Stop ${r}` : 'Stop dev server'; }
    case 'call.answer': return `Answer ${agentName(ctx, s.args.agentId)}: ${s.args.text}`;
    case 'call.dismiss': return `Dismiss ${agentName(ctx, s.args.agentId)}'s call`;
    case 'nav.addRepo': return s.args.path ? `Add repo ${s.args.path}` : 'Add a repo';
    case 'nav.newWorktree': return s.args.repoPath ? `New worktree in ${ctx.repos?.find((r) => r.path === s.args.repoPath)?.name ?? s.args.repoPath}` : 'New worktree';
    case 'nav.newFocus': return `Open the New focus window${s.args.name ? ` for "${s.args.name}"` : ''}`;
    case 'settings.close': return 'Close Settings';
    case 'nav.page': return `Open ${PAGE_LABEL[s.args.page]}`;
    case 'settings.open': return `Open Settings → ${s.args.section}`;
    case 'agent.ask': return `Ask ${agentName(ctx, s.args.agentId)}: ${s.args.question}`;
    case 'agent.interrupt': return `Stop ${agentName(ctx, s.args.agentId)}`;
    case 'agent.steer': return `Stop ${agentName(ctx, s.args.agentId)} and tell it: ${s.args.text}`;
    case 'agent.recap': return s.args.focus ? `Recap the agents in ${s.args.focus}` : s.args.agentIds === 'all' ? 'Recap all agents' : `Recap ${s.args.agentIds.map((id) => agentName(ctx, id)).join(', ')}`;
    case 'ui.sidebar': return `${s.args.show === null ? 'Toggle' : s.args.show ? 'Show' : 'Hide'} the sidebar`;
    case 'focus.edit': {
      const a = s.args;
      const focus = ctx.focuses.find((f) => f.id === a.focusId)?.name ?? a.focusId ?? '';
      const names = a.worktreePaths.map((p) => worktreeLabel(ctx, p)).join(', ');
      if (a.op === 'create') return `Create Focus ${a.name}${names ? ` (${names})` : ''}`;
      if (a.op === 'rename') return `Rename Focus ${focus} to ${a.name}`;
      if (a.op === 'delete') return `Delete Focus ${focus}`;
      return a.op === 'add' ? `Add ${names} to Focus ${focus}` : `Remove ${names} from Focus ${focus}`;
    }
    case 'settings.set': return `Set ${(Object.hasOwn(SETTINGS, s.args.setting) ? SETTINGS[s.args.setting]!.label : null) ?? s.args.setting} to ${s.args.value}`;
  }
}

export function agentName(ctx: ParseContext, agentId: string): string {
  const peer = ctx.peers.find((p) => p.agentId === agentId);
  return peer?.alias ?? agentId.split('@')[0]!;
}

export function plan(ctx: ParseContext, steps: Step[], source: PlanSource, executable: boolean, alternatives?: Plan[]): Plan {
  return {
    steps, source, executable: executable && steps.length > 0,
    summary: steps.map((s) => summarize(ctx, s)).join(', then '),
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
  };
}
export const explain = (summary: string, source: PlanSource, alternatives?: Plan[]): Plan =>
  ({ steps: [], source, summary, executable: false, ...(alternatives && alternatives.length > 0 ? { alternatives } : {}) });

// ---------- step builders ----------

export function openStep(ctx: ParseContext, mode: AgentMode | 'shell', worktreePath: string, place: Place | null, payload?: { command?: string; prompt?: string }): Step {
  const args: ActionArgs['tab.open'] = { mode, worktreePath, place, ...(payload?.command ? { command: payload.command } : {}), ...(payload?.prompt ? { prompt: payload.prompt } : {}) };
  const ran = args.command !== undefined;
  const chips: Chip[] = [
    { label: `Open ${mode}` },
    ...(place ? [placeChip(ctx, place)] : []),
    ...(args.command ? [{ label: `run ${args.command}` }] : []),
    ...(args.prompt ? [{ label: `"${args.prompt}"` }] : []),
  ];
  return mk('tab.open', args, { kind: 'none' }, { risk: ran ? 'exec' : 'spawn', where: 'server', undoable: !ran }, chips, ctx);
}

export function runStep(ctx: ParseContext, command: string, target: Target): Step {
  return mk('shell.run', { command }, target, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `run ${command}` }, targetChip(ctx, target, (n) => `in ${n}`)], ctx);
}

/** `$`/run semantics: in the focused shell, else a new shell right of the focus. */
export function shellCommand(ctx: ParseContext, command: string): Step | string {
  if (ctx.focused?.mode === 'shell') return runStep(ctx, command, tabTargetIn(ctx, ctx.focused));
  const wt = here(ctx);
  if (!wt) return 'No worktree is open';
  const place: Place = ctx.focused ? { split: 'right', anchor: tabTargetIn(ctx, ctx.focused), focus: false } : { split: 'tab', anchor: { kind: 'none' }, focus: true };
  return openStep(ctx, 'shell', wt, place, { command });
}

export function messageStep(ctx: ParseContext, agentId: string, text: string): Step {
  return mk('agent.message', { agentId, text }, { kind: 'none' }, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `Ask ${agentName(ctx, agentId)}` }, { label: text }], ctx);
}

/** A run command's name for the row (the current worktree's are known by id); null = the default. */
export function runLabel(ctx: ParseContext, worktreePath: string, run: string | null | undefined): string | null {
  if (!run) return null;
  const known = worktreePath === ctx.currentWorktree ? ctx.runCommands?.find((r) => r.id === run) : undefined;
  return known?.name ?? run;
}

/** Stop an agent's turn (the card's ⌃C, or the model's agent.interrupt). */
export function interruptStep(ctx: ParseContext, agentId: string): Step {
  return mk('agent.interrupt', { agentId }, { kind: 'none' }, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `Stop ${agentName(ctx, agentId)}` }], ctx);
}

/** Stop its turn, then tell it `text` (the card's ⌘↵ Steer, or the model's agent.steer). */
export function steerStep(ctx: ParseContext, agentId: string, text: string): Step {
  return mk('agent.steer', { agentId, text }, { kind: 'none' }, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `Stop ${agentName(ctx, agentId)}` }, { label: text }], ctx);
}

const tabMeta = (target: Target, action: 'close' | 'focus' | 'interrupt'): Meta => {
  if (action === 'focus') return { risk: 'layout', where: 'hub', undoable: true };
  const browser = target.kind === 'tab' && target.ref.mode === 'browser';
  // Undo can reopen neither a closed Browser tab nor a killed session.
  if (action === 'close') return browser ? { risk: 'layout', where: 'hub', undoable: false } : { risk: 'destructive', where: 'server', undoable: false };
  return { risk: 'exec', where: 'server', undoable: false };
};

export function tabStep(ctx: ParseContext, action: 'close' | 'focus' | 'interrupt', target: Target): Step {
  const verb = action === 'close' ? 'Close' : action === 'focus' ? 'Focus' : 'Interrupt';
  const id = `tab.${action}` as const;
  return mk(id, {} as ActionArgs[typeof id], target, tabMeta(target, action), [targetChip(ctx, target, (n) => `${verb} ${n}`)], ctx);
}

/** Same rules as the server's normaliseUrl: a bare host is https, localhost and a dotless name with a port are http, only http(s). */
export function normaliseUrl(raw: string): string | null {
  const s = raw.trim();
  const local = /^((localhost|127\.0\.0\.1|\[::1\])(:\d+)?|[a-z0-9-]+:\d+)([/?#]|$)/i.test(s);
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d+([/?#]|$))/i.test(s) ? s : `${local ? 'http' : 'https'}://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

// ---------- calls and the shell line ----------

export type Call = NonNullable<ParseContext['calls']>[number];

/** Answer a call with `text`, or dismiss it (`text` null). */
export const callStep = (ctx: ParseContext, c: Call, text: string | null): Step => text === null
  ? mk('call.dismiss', { callId: c.id, agentId: c.agentId }, { kind: 'none' }, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `Dismiss ${agentName(ctx, c.agentId)}'s call` }], ctx)
  : mk('call.answer', { callId: c.id, agentId: c.agentId, text }, { kind: 'none' }, { risk: 'exec', where: 'server', undoable: false },
    [{ label: `Answer ${agentName(ctx, c.agentId)}` }, { label: text }], ctx);

function shellPlan(ctx: ParseContext, rest: string, executable: boolean): Plan {
  const command = rest.trim();
  if (!command) return explain('Type a command after $', 'prefix');
  const step = shellCommand(ctx, command);
  return typeof step === 'string' ? explain(step, 'prefix') : plan(ctx, [step], 'prefix', executable);
}

/** The box's one local reading: `$ command`, typed literally into the focused
 * shell (pasted, it waits for a second ⏎). Everything else is natural
 * language and the model's job (model.ts planFromModel): an empty plan here,
 * which the box sends on. Never throws. */
export function parse(input: ParseInput, ctx: ParseContext): Plan {
  const text = input.text.trim();
  if (!text) return explain('', 'rule');
  // Multi-line input is pasted material: never a command line.
  if (!/[\r\n]/.test(text) && text.startsWith('$')) return shellPlan(ctx, text.slice(1), !input.pasted);
  return explain('', 'fallback');
}
