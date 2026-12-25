// Jarvis safety: which steps need a second confirm, and the preview-time
// binding that refuses to run a step whose target moved under it.
import { shellCommands, type ShellCommand } from './shellLine';
import type { ParseContext, Plan, Step, TabRef } from './types';

const UNCLEAR = 'can’t tell what this command would do';
/** Longer lines are not read (this runs on every keystroke). */
const LINE_MAX = 2_000;

/** Short flags of a word list merged into one set: `-r -f` and `-rf` both give {r,f}. */
const shortFlags = (words: string[]): Set<string> =>
  new Set(words.filter((w) => /^-[A-Za-z]+$/.test(w)).flatMap((w) => [...w.slice(1)]));

// git's own options that take the next word (`git -C ../api push`).
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path', '--attr-source']);

// Interpreters, and the flags that take code from the line.
const INTERPRETERS: [RegExp, RegExp][] = [
  [/^python[\d.]*$/, /^-[A-Za-z]*c/],
  [/^(perl|ruby|osascript)$/, /^-(?!r)[A-Za-z]*[eE]/],
  [/^(node|bun)$/, /^(-p?e|--eval(=.*)?|--print=.*)$/],
];

/** One command's words → why it is destructive, or null. */
type Rule = (words: string[]) => string | null;

const RULES: Rule[] = [
  (w) => {
    if (w[0] !== 'rm') return null;
    const f = shortFlags(w);
    const recursive = f.has('r') || f.has('R') || w.includes('--recursive');
    const force = f.has('f') || w.includes('--force');
    if (recursive) return `recursive delete (rm -r${force ? 'f' : ''})`;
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
    if (sub === 'push' && (args.includes('--mirror') || args.includes('--delete') || f.has('d') || args.some((x) => /^:./.test(x)))) return 'deletes remote branches';
    if (sub === 'stash' && (args[0] === 'clear' || args[0] === 'drop')) return 'deletes stashed changes';
    if ((sub === 'checkout' || sub === 'switch') && (f.has('f') || args.includes('--force') || args.includes('--discard-changes'))) return 'discards uncommitted changes';
    if (sub === 'submodule' && args.includes('foreach')) {
      const each = args.slice(args.indexOf('foreach') + 1);
      while (each[0]?.startsWith('-')) each.shift();
      return each.includes('foreach') ? UNCLEAR : destructiveCommand(each.join(' '));
    }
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
  (w) => (/^(docker|podman)(-compose)?$/.test(w[0]!) && w.includes('down') && (shortFlags(w).has('v') || w.includes('--volumes')) ? 'deletes the containers’ volumes' : null),
  (w) => (/^rimraf(@|$)/.test(w[0]!) ? 'recursive delete (rimraf)' : null),
  (w) => (w[0] === 'kubectl' && w.includes('delete') ? 'kubectl delete' : null),
  // Code of another language, on the line itself.
  (w) => {
    const code = INTERPRETERS.find(([name]) => name.test(w[0]!))?.[1];
    const flags = code ? w.slice(1, 1 + commandIndex(w[0]!, w.slice(1))) : [];
    if (code && flags.some((x) => code.test(x))) return UNCLEAR;
    // `node -p process.version` only reads; a call could do anything.
    const print = w[0] === 'node' || w[0] === 'bun' ? flags.findIndex((x) => x === '-p' || x === '--print') : -1;
    return print >= 0 && !/^[\w.]+$/.test(w[print + 2] ?? '') ? UNCLEAR : null;
  },
];

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
// Programs that run the command after them, with the options that take the next
// word (`sudo -u bob rm`): these are not the command.
const PREFIXES: Record<string, string[]> = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-T', '-r', '-t', '-U', '-D', '-R', '--user', '--group', '--host', '--prompt', '--chdir', '--chroot'],
  doas: ['-u', '-C'], env: ['-u', '-C', '--unset', '--chdir'], nice: ['-n'], ionice: ['-c', '-n'], time: ['-o', '-f'], exec: ['-a'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-s', '-E', '-a', '-J', '-R', '-S'], timeout: ['-k', '-s'], gtimeout: ['-k', '-s'], stdbuf: ['-i', '-o', '-e'], caffeinate: ['-t', '-w'],
  arch: ['-e', '-d'], xcrun: ['--sdk', '-sdk', '--toolchain', '-toolchain'], npx: ['-p', '--package'],
  nohup: [], command: [], builtin: [], noglob: [], nocorrect: [], setsid: [], busybox: [], repeat: [], coproc: [],
};
const VALUE_OPTIONS: Record<string, string[]> = {
  ...PREFIXES,
  ssh: ['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B'],
  ...Object.fromEntries([...SHELLS].map((x) => [x, ['-o', '-O', '--rcfile', '--init-file']])),
  python: ['-W', '-X'], python3: ['-W', '-X'], node: ['-r', '--require', '--import'], ruby: ['-r', '-I'],
};
/** Words before the command that are no option: a duration, a host, a count. */
const POSITIONALS: Record<string, number> = { timeout: 1, gtimeout: 1, ssh: 1, repeat: 1 };
const RUNNERS = new Set([...Object.keys(PREFIXES), ...SHELLS, 'eval', 'source', '.', 'ssh', 'su', 'watch', 'parallel', 'find', 'fd', 'docker', 'podman', 'kubectl', 'function', 'trap']);
// Of those, the ones that read an argument as a shell line of its own.
const LINE_RUNNERS = new Set([...SHELLS, 'eval', 'source', '.', 'ssh', 'su', 'watch', 'parallel', 'env', 'trap', 'npx']);
// Programs that only read or install: their arguments are never commands (`xargs grep kill`).
const NO_COMMAND_INSIDE = new Set(['grep', 'egrep', 'fgrep', 'ls', 'cat', 'head', 'tail', 'less', 'more', 'wc', 'uniq', 'cut', 'tr', 'diff', 'stat', 'file', 'du', 'df', 'ps', 'jq', 'echo', 'printf', 'which', 'whereis',
  'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'brew', 'apk', 'snap', 'port']);
const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);

const isAssignment = (w: string) => /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w);
/** `/bin/rm` is `rm`. */
const programOf = (word: string) => word.split('/').pop()!;
/** The program's name is only known once the shell expands it (`$CMD`, `!!`, `{rm,-rf}`). */
const isUnknownProgram = (word: string) => !/^\[\[?$/.test(word) && /[$*?{[!]/.test(programOf(word));
const REDIRECT = /^\d*&?[<>]/;
/** A redirection whose file is the next word. */
const OPEN_REDIRECT = /^\d*&?[<>]+[&|]?$/;

/** Where in a program's arguments its own options end: the command a wrapper
 * runs, or a shell's script. The length when there is none. */
function commandIndex(program: string, args: string[]): number {
  const valued = VALUE_OPTIONS[program] ?? [];
  let positionals = POSITIONALS[program] ?? 0;
  let i = 0;
  while (i < args.length) {
    const a = args[i]!;
    if (OPEN_REDIRECT.test(a)) i += 2;
    // `-nu bob`: the last of joined flags takes the value.
    else if (a.startsWith('-')) i += valued.includes(a) || (/^-[A-Za-z]{2,}$/.test(a) && valued.includes(`-${a.at(-1)}`)) ? 2 : 1;
    else if (REDIRECT.test(a) || isAssignment(a) || a === '{}') i++;
    else if (positionals > 0) { positionals--; i++; } else break;
  }
  return Math.min(i, args.length);
}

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
    if (OPEN_REDIRECT.test(w)) i++; // the file is the next word
    else if (!KEYWORDS.has(w) && !isAssignment(w) && !REDIRECT.test(w)) break;
  }
  return words.slice(i);
}

/** The first rule the words hit, starting at any of the first `until`. */
const hitWithin = (words: string[], until: number): string | null => {
  for (let i = 0; i < until; i++) {
    const hit = ruleHit(words.slice(i));
    if (hit) return hit;
  }
  return null;
};

function commandRisk({ words, piped }: ShellCommand): string | null {
  let w = fromProgram(words);
  // Each turn peels one wrapper off: `nohup sudo -E rm …`.
  for (;;) {
    if (w.length === 0) return null;
    if (isUnknownProgram(w[0]!)) return UNCLEAR;
    const hit = ruleHit(w);
    if (hit) return hit;

    const program = programOf(w[0]!);
    const rest = w.slice(1);
    if (/^(npm|pnpm|yarn|bun)$/.test(program) && /^(exec|dlx|x)$/.test(rest[0] ?? '')) { w = ['npx', ...rest.slice(1)]; continue; }
    if (program === 'command' && /^-[vV]/.test(rest[0] ?? '')) return null;
    if (program === 'find' || program === 'fd') return execRisk(rest);
    const at = commandIndex(program, rest);
    // Commands fed from a pipe or a here-string (`curl … | sh`).
    if ((SHELLS.has(program) || INTERPRETERS.some(([name]) => name.test(program))) && isFed(rest, at, piped)) return UNCLEAR;
    if (!RUNNERS.has(program)) return null;

    const inner = rest[at];
    if (inner !== undefined && (Object.hasOwn(PREFIXES, program) || program === 'ssh')) {
      // An option read wrongly must not hide a command among the skipped words.
      const skipped = hitWithin(rest, at);
      if (skipped) return skipped;
      // ssh joins its words into one line for the other side.
      const remote = program === 'ssh' ? destructiveCommand(rest.slice(at).join(' ')) : null;
      if (remote) return remote;
      if (!/\s/.test(inner)) { // else it is a whole line, read below
        if (NO_COMMAND_INSIDE.has(programOf(inner))) return null;
        if (program !== 'ssh' && (KEYWORDS.has(inner) || RUNNERS.has(programOf(inner)))) { w = fromProgram(rest.slice(at)); continue; }
      }
      if (program !== 'ssh' && isUnknownProgram(inner)) return UNCLEAR;
    }
    return anywhereRisk(w, piped);
  }
}

/** `-exec` and friends of find and fd: each is a command of its own. */
function execRisk(args: string[]): string | null {
  let from = -1;
  for (let i = 0; i <= args.length; i++) {
    if (i < args.length && !/^(-exec(dir)?|-ok(dir)?|-x|-X|--exec(-batch)?)$/.test(args[i]!)) continue;
    const hit = from >= 0 ? commandRisk({ words: args.slice(from, i), piped: false }) : null;
    if (hit) return hit;
    from = i + 1;
  }
  return null;
}

/** A shell or interpreter whose program arrives on its input: no script named (`at` = where it would be). */
const isFed = (args: string[], at: number, piped: boolean): boolean =>
  args.some((x) => x.startsWith('<<')) || (piped && (at >= args.length || args.includes('-s') || /^\/dev\/(stdin|fd\/)/.test(args[at]!)));

/** A runner whose command could be any later word, or a line inside one: a
 * needless confirm is better than a missed command. */
function anywhereRisk(w: string[], piped: boolean): string | null {
  const hit = hitWithin(w.slice(1), w.length - 1);
  if (hit) return hit;
  const reader = w.findIndex((x) => LINE_RUNNERS.has(programOf(x)));
  if (reader < 0) return null;
  const args = w.slice(reader + 1);
  for (const arg of args) {
    const inner = /[\s;&|$`(]/.test(arg) ? destructiveCommand(arg) : null;
    if (inner) return inner;
  }
  const program = programOf(w[reader]!);
  return SHELLS.has(program) && isFed(args, commandIndex(program, args), piped) ? UNCLEAR : null;
}

/** Why a shell line needs a confirm, or null: a destructive command this file
 * knows, however it is chained, wrapped or quoted, or a line it cannot read.
 * A second look before ⏎, not a guard. It does not promise to catch everything:
 * it knows only the RULES and wrappers above, and never looks inside a script,
 * an alias, a package's `run` command or a program it has no rule for. */
export function destructiveCommand(command: string): string | null {
  if (command.length > LINE_MAX) return UNCLEAR;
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
