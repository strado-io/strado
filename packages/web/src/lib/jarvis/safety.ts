// Jarvis safety: which steps need a second confirm, and the preview-time
// binding that refuses to run a step whose target moved under it.
import { shellCommands, type ShellCommand } from './shellLine';
import type { ParseContext, Plan, Step, TabRef } from './types';

const UNCLEAR = 'can’t tell what this command would do';

/** Short flags of a word list merged into one set: `-r -f` and `-rf` both give {r,f}. */
const shortFlags = (words: string[]): Set<string> =>
  new Set(words.filter((w) => /^-[A-Za-z]+$/.test(w)).flatMap((w) => [...w.slice(1)]));

// git's own options that take the next word (`git -C ../api push`).
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path', '--attr-source']);

/** One command's words → why it is destructive, or null. */
type Rule = (words: string[]) => string | null;

const RULES: Rule[] = [
  (w) => {
    if (w[0] !== 'rm') return null;
    const f = shortFlags(w);
    const recursive = f.has('r') || f.has('R') || w.includes('--recursive');
    const force = f.has('f') || w.includes('--force');
    if (recursive && force) return 'recursive delete (rm -rf)';
    return w.some((x) => x.startsWith('$')) ? UNCLEAR : null;
  },
  (w) => {
    if (w[0] !== 'git') return null;
    let at = 1;
    while (w[at]?.startsWith('-')) at += GIT_VALUE_OPTIONS.has(w[at]!) ? 2 : 1;
    const sub = w[at];
    const args = w.slice(at + 1);
    const f = shortFlags(args);
    if (sub?.startsWith('$')) return UNCLEAR;
    if (sub === 'push' && (args.some((x) => x.startsWith('--force')) || f.has('f') || args.some((x) => /^\+[^\s]/.test(x)))) return 'force push';
    if (sub === 'reset' && args.includes('--hard')) return 'hard reset (discards changes)';
    if (sub === 'clean' && (f.has('f') || args.includes('--force'))) return 'git clean (deletes untracked files)';
    if (sub === 'branch' && (f.has('D') || (args.includes('--delete') && args.includes('--force')))) return 'force-delete a branch';
    if ((sub === 'checkout' || sub === 'restore') && args.includes('.')) return 'discard all working-tree changes';
    return null;
  },
  (w) => (['kill', 'killall', 'pkill'].includes(w[0]!) ? 'kills processes' : null),
  (w) => (/^mkfs(\.|$)/.test(w[0]!) ? 'formats a disk' : null),
  (w) => (w[0] === 'dd' && w.some((x) => x.startsWith('of=')) ? 'raw disk write (dd)' : null),
  (w) => {
    if (w[0] !== 'chmod' && w[0] !== 'chown') return null;
    return shortFlags(w).has('R') || w.includes('--recursive') ? `recursive ${w[0]}` : null;
  },
  (w) => (w[0] === 'truncate' ? 'truncates a file' : null),
  (w) => (w[0] === 'find' && w.includes('-delete') ? 'deletes every file it finds' : null),
  (w) => (w[0] === 'docker' && w.includes('prune') ? 'docker prune' : null),
  (w) => (w[0] === 'kubectl' && w.includes('delete') ? 'kubectl delete' : null),
  // Code of another language, on the line itself.
  (w) => {
    if (!/^(python[\d.]*|node|bun|perl|ruby|osascript)$/.test(w[0]!)) return null;
    const firstArg = w.findIndex((x, i) => i > 0 && !x.startsWith('-'));
    return w.slice(1, firstArg < 0 ? undefined : firstArg).some((x) => /^(-[A-Za-z]*[ce]|-[pE]|--eval|--print)$/.test(x)) ? UNCLEAR : null;
  },
];

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
// Commands whose arguments are, or hold, another command.
const PREFIXES = new Set(['sudo', 'doas', 'env', 'nice', 'nohup', 'time', 'command', 'builtin', 'exec', 'noglob', 'nocorrect', 'xargs', 'timeout', 'gtimeout', 'stdbuf', 'setsid', 'ionice', 'caffeinate']);
const RUNNERS = new Set([...PREFIXES, ...SHELLS, 'eval', 'source', '.', 'ssh', 'su', 'watch', 'parallel', 'find', 'fd', 'docker', 'podman', 'kubectl', 'function', 'coproc']);
// Of those, the ones that read an argument as a shell line of its own.
const LINE_RUNNERS = new Set([...SHELLS, 'eval', 'source', '.', 'ssh', 'su', 'watch', 'parallel', 'env']);
const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);

const isAssignment = (w: string) => /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w);
/** `/bin/rm` is `rm`. */
const programOf = (word: string) => word.split('/').pop()!;
/** The program's name is only known once the shell expands it (`$CMD`, `!!`, `{rm,-rf}`). */
const isUnknownProgram = (word: string) => !/^\[\[?$/.test(word) && /[$*?{[!]/.test(programOf(word));
const ruleHit = (words: string[]): string | null => {
  const named = [programOf(words[0]!), ...words.slice(1)];
  for (const rule of RULES) {
    const hit = rule(named);
    if (hit) return hit;
  }
  return null;
};

/** The words from the program on: keywords, `X=y` and redirections before it dropped. */
function fromProgram(words: string[]): string[] {
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i]!;
    if (/^\d*&?[<>]+[&|]?$/.test(w)) i++; // the file is the next word
    else if (!KEYWORDS.has(w) && !isAssignment(w) && !/^\d*&?[<>]/.test(w)) break;
  }
  return words.slice(i);
}

function commandRisk({ words, piped }: ShellCommand): string | null {
  const w = fromProgram(words);
  if (w.length === 0) return null;
  if (isUnknownProgram(w[0]!)) return UNCLEAR;
  const hit = ruleHit(w);
  if (hit) return hit;

  const program = programOf(w[0]!);
  if (!RUNNERS.has(program) || (program === 'command' && /^-[vV]/.test(w[1] ?? ''))) return null;
  let rest = w.slice(1);
  if (program === 'find' || program === 'fd') {
    const exec = rest.findIndex((x) => /^(-exec(dir)?|-ok(dir)?|-x|-X|--exec(-batch)?)$/.test(x));
    if (exec < 0) return null;
    rest = rest.slice(exec + 1);
  }
  if (PREFIXES.has(program)) {
    const inner = rest.find((x) => !x.startsWith('-') && !isAssignment(x) && x !== '{}');
    if (inner && isUnknownProgram(inner)) return UNCLEAR;
  }
  // Its flags may take values (`sudo -u bob rm`), so any later word can be the
  // command: a needless confirm is better than a missed one.
  for (let i = 0; i < rest.length; i++) {
    const inner = ruleHit(rest.slice(i));
    if (inner) return inner;
  }
  const reader = w.findIndex((x) => LINE_RUNNERS.has(programOf(x)));
  if (reader < 0) return null;
  const args = w.slice(reader + 1);
  for (const arg of args) {
    const inner = /[\s;&|$`(]/.test(arg) ? destructiveCommand(arg) : null;
    if (inner) return inner;
  }
  // A shell fed its commands from a pipe or a here-string (`curl … | sh`).
  const fed = args.some((x) => x.startsWith('<<')) || (piped && (args.includes('-s') || args.every((x) => x.startsWith('-'))));
  return SHELLS.has(programOf(w[reader]!)) && fed ? UNCLEAR : null;
}

/** Why a shell line needs a confirm, or null: the first destructive command
 * in it, however it is chained, wrapped or quoted, or that the line cannot be read. */
export function destructiveCommand(command: string): string | null {
  if (/\bdrop\s+(table|database|schema|index|view|keyspace)\b/i.test(command)) return 'SQL DROP';
  if (/>\s*\/dev\/(sd|r?disk|nvme|hd)/.test(command)) return 'writes to a raw disk';
  const commands = shellCommands(command);
  if (!commands) return UNCLEAR;
  for (const c of commands) {
    const hit = commandRisk(c);
    if (hit) return hit;
  }
  return null;
}

/** The same slot; an execution id, when both have one, is checked apart (stillThere). */
export const sameRef = (a: TabRef, b: TabRef): boolean =>
  a.worktreePath === b.worktreePath && a.mode === b.mode && a.sessionId === b.sessionId;

const tabOf = (ctx: ParseContext, ref: TabRef) => ctx.tabs.find((t) => sameRef(t, ref));

/** Why `step` needs a second confirm, or null. */
export function isDestructive(step: Step, ctx: ParseContext): string | null {
  const command = step.action === 'shell.run' ? step.args.command
    : step.action === 'tab.open' ? step.args.command : undefined;
  if (command) {
    const hit = destructiveCommand(command);
    if (hit) return hit;
    if (step.suggested) return 'suggested by the model — check the command before running it';
  }
  if ((step.action === 'tab.close' || step.action === 'tab.interrupt') && step.target.kind === 'tab') {
    const t = tabOf(ctx, step.target.ref);
    // Only live work earns a confirm: an idle tab closes/stops at once.
    if (t?.busy) {
      const name = t.alias ?? t.agentId?.split('@')[0] ?? `${t.mode}-${t.sessionId}`;
      const verb = step.action === 'tab.close' ? 'close' : 'interrupt';
      return `${name} is ${t.mode === 'shell' ? 'running something' : 'working'} — ${verb} it anyway?`;
    }
  }
  if (step.action === 'focus.edit' && step.args.op === 'delete') {
    return `Delete Focus ${ctx.focuses.find((f) => f.id === step.args.focusId)?.name ?? 'this'}?`;
  }
  if (step.fromModel) {
    // The model never answers for the user: a call is always a yes/no.
    const who = (id: string) => id.split('@')[0];
    if (step.action === 'call.answer') return `Answer ${who(step.args.agentId)}'s call: "${step.args.text}"`;
    if (step.action === 'call.dismiss') return `Dismiss ${who(step.args.agentId)}'s call`;
    // Stopping a turn loses its work in flight: the user says yes first.
    if (step.action === 'agent.interrupt') return `Stop ${who(step.args.agentId)}? Its turn ends where it is`;
    if (step.action === 'agent.steer') return `Stop ${who(step.args.agentId)} and tell it: "${step.args.text}"`;
    // Sharing usage data is the user's own decision, not a model's guess.
    if (step.action === 'settings.set' && step.args.setting === 'privacy.telemetry' && step.args.value === 'on') return 'Turn telemetry on (shares usage data)?';
    if (step.action === 'settings.set' && step.args.setting === 'commandbox.localOnly' && step.args.value === 'off') return 'Turn Local only off (commands may be sent to the model)?';
    const anchor = 'place' in step.args ? step.args.place?.anchor : undefined;
    for (const target of [step.target, anchor]) {
      if (target?.kind === 'tab' && tabOf(ctx, target.ref)?.humanActive) return "you're using that tab right now";
    }
  }
  return null;
}

/** `step` with needsConfirm/confirmReason recomputed against `ctx`. Call it
 * after anything changes a step. */
export function withSafety(step: Step, ctx: ParseContext): Step {
  const { confirmReason: _stale, ...rest } = step;
  const reason = isDestructive(step, ctx);
  return (reason ? { ...rest, needsConfirm: true, confirmReason: reason } : { ...rest, needsConfirm: false }) as Step;
}

/** `*Instance`: the hub instance the preview saw in that slot (TabInfo.instance). */
export type BoundStep = { step: Step; ref: TabRef | null; anchor: TabRef | null; busy: boolean; refInstance?: string; anchorInstance?: string };
export type Verdict = { ok: true } | { ok: false; reason: 'target_gone' | 'target_busy' | 'target_replaced' };

/** The tab a step places itself beside, when it names one. */
function anchorOf(step: Step): TabRef | null {
  const place = 'place' in step.args ? step.args.place : null;
  return place && place.anchor.kind === 'tab' ? place.anchor.ref : null;
}

/** Snapshot what the step depends on: its tab, its anchor tab, and whether the tab was busy. */
export function bindTarget(step: Step, ctx: ParseContext): BoundStep {
  const ref = step.target.kind === 'tab' ? step.target.ref : null;
  const anchor = anchorOf(step);
  const seen = ref ? tabOf(ctx, ref) : undefined;
  return { step, ref, anchor, busy: !!seen?.busy, refInstance: seen?.instance, anchorInstance: anchor ? tabOf(ctx, anchor)?.instance : undefined };
}

/** The tab is still there, and still the same occupant. Same slot with
 * another execution (registry) or another hub instance means the tab was
 * closed and its number reused; each is decidable only when both sides know it. */
function stillThere(ref: TabRef, instance: string | undefined, now: ParseContext): Verdict & { info?: ReturnType<typeof tabOf> } {
  const t = tabOf(now, ref);
  if (!t) return { ok: false, reason: 'target_gone' };
  if (ref.executionId && t.executionId && t.executionId !== ref.executionId) return { ok: false, reason: 'target_replaced' };
  if (instance && t.instance && t.instance !== instance) return { ok: false, reason: 'target_replaced' };
  return { ok: true, info: t };
}

/** Right before running: the tabs the step uses must still be there (and the
 * same), and a close/interrupt confirmed on an idle tab must not now hit a busy
 * one. Nothing else about the layout matters — a moved pane or a re-render is
 * not a reason to refuse (it false-fired on auto-run). */
export function verifyTarget(bound: BoundStep, now: ParseContext): Verdict {
  if (bound.ref) {
    const v = stillThere(bound.ref, bound.refInstance, now);
    if (!v.ok) return { ok: false, reason: v.reason };
    const a = bound.step.action;
    if ((a === 'tab.close' || a === 'tab.interrupt') && v.info?.busy && !bound.busy) return { ok: false, reason: 'target_busy' };
  }
  if (bound.anchor) {
    const v = stillThere(bound.anchor, bound.anchorInstance, now);
    if (!v.ok) return { ok: false, reason: v.reason };
  }
  return { ok: true };
}

export type BoundPlan = { plan: Plan; steps: BoundStep[] };

export const bindPlan = (plan: Plan, ctx: ParseContext): BoundPlan => ({ plan, steps: plan.steps.map((s) => bindTarget(s, ctx)) });

/** Verify every step up front; the first failure names its index. */
export function verifyPlan(bound: BoundPlan, now: ParseContext): { ok: true } | { ok: false; reason: string; step: number } {
  for (const [i, s] of bound.steps.entries()) {
    const v = verifyTarget(s, now);
    if (!v.ok) return { ...v, step: i };
  }
  return { ok: true };
}
