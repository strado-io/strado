import { AppError } from '../../errors.js';
import type { JobContext } from '../jobs.js';
import { stepReporter } from '../jobSteps.js';
import type { SpawnSpec, TerminalManager } from '../terminalManager.js';
import { isNewer } from '../version.js';
import { refusal, warnings as boxWarnings } from './checks.js';
import type { SshHost } from './hosts.js';
import { podmanInstallCommand, podmanNeeded } from './podman.js';
import type { Destination, SshSession } from './session.js';
import {
  SSH_SETUP_KEY_PREFIX, SSH_SETUP_STEPS,
  type RemoteFacts, type SshSetupQuestion, type SshSetupResult,
} from './types.js';

// One "Add over SSH" run, start to finish: connect (pty), check, install,
// pair, service, podman, online. Exit codes come from the processes we spawn,
// never from parsing what the box prints. Every error is a fixed sentence: box
// output can carry anything, and the pair code must never ride along. Logins
// are not synced here: the first trust of a runner is the user's own click.

export type SetupDeps = {
  openSession(dest: Destination): Promise<SshSession>;
  terminal: Pick<TerminalManager, 'ensure' | 'onExit' | 'status' | 'kill'>;
  /** cwd for the setup pty. */
  home: string;
  apiUrl: string;
  cloud: {
    listRunnerIds(): Promise<string[]>;
    mintPairCode(): Promise<string>;
    isOnline(runnerId: string): Promise<boolean>;
  };
  /** The runner version the release feed offers, or null when unreachable. */
  feedVersion(): Promise<string | null>;
  probeScript: string;
  parseProbe(out: string): RemoteFacts;
  recordHost(runnerId: string, host: SshHost): Promise<void>;
  sleep(ms: number): Promise<void>;
  pollTimeoutMs: number;
  pollIntervalMs: number;
};

const CANCELLED = 'setup cancelled';
const LINGER_COMMAND = 'loginctl enable-linger 2>/dev/null || sudo loginctl enable-linger "$(id -un)"';
const SEMVER = /^\d+\.\d+\.\d+$/;
const MIN_PAIR_VERSION = '0.1.32';
const TOO_OLD_TO_PAIR = "the runner on this box is older than 0.1.32 and can't pair over SSH — allow the upgrade and retry";
/** A hand-built "0.1.31-als" reads as 0.1.31. */
const tooOldToPair = (v: string) => isNewer(v, MIN_PAIR_VERSION);

/** The live handle the routes hold: answers questions, cancels the run. Q is
 *  the question minus its id; the frame's message is `message`, else q's own. */
export type SetupRun<Q extends object = Omit<SshSetupQuestion, 'id'>> = {
  signal: AbortSignal;
  ask(ctx: JobContext, q: Q, message?: string): Promise<boolean>;
  /** False when no such question is waiting. */
  answer(questionId: string, yes: boolean): boolean;
  cancel(): void;
  /** Every transcript line so far (the last TRANSCRIPT_MAX), for a page that
   *  attaches late: frames are live, a job keeps only its latest. */
  transcript: string[];
};

export const TRANSCRIPT_MAX = 2000;
const LINE_MAX = 500;
/** Box output as one plain line: escapes and control characters out, cut. */
const plainLine = (s: string) =>
  s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, LINE_MAX);

export function createSetupRun<Q extends object = Omit<SshSetupQuestion, 'id'>>(cancelled = CANCELLED): SetupRun<Q> {
  const abort = new AbortController();
  const waiting = new Map<string, (yes: boolean) => void>();
  let n = 0;
  return {
    signal: abort.signal,
    ask(ctx, q, message) {
      const id = `q${++n}`;
      return untilCancelled(abort.signal, new Promise<boolean>((resolve) => {
        waiting.set(id, resolve);
        ctx.progress(message ?? (q as { message?: string }).message ?? '', { question: { id, ...q } });
      }), cancelled).finally(() => waiting.delete(id));
    },
    answer(questionId, yes) {
      const resolve = waiting.get(questionId);
      if (!resolve) return false;
      resolve(yes);
      return true;
    },
    cancel: () => abort.abort(),
    transcript: [],
  };
}

export function untilCancelled<T>(signal: AbortSignal, p: Promise<T>, cancelled = CANCELLED): Promise<T> {
  if (signal.aborted) return Promise.reject(new AppError('CONFLICT', cancelled));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AppError('CONFLICT', cancelled));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

const fail = (message: string) => new AppError('VALIDATION', message);

export async function runSshSetup(
  ctx: JobContext,
  input: { jobId: string; dest: Destination; name: string | null },
  deps: SetupDeps,
  run: SetupRun,
): Promise<SshSetupResult> {
  const key = `${SSH_SETUP_KEY_PREFIX}${input.jobId}`;
  const reporter = stepReporter(ctx, SSH_SETUP_STEPS);
  /** One transcript line: a detail frame now, and kept on the run. Only our
   *  own sentences and the install output go here — never pair output. */
  const say = (text: string) => {
    const line = plainLine(text);
    run.transcript.push(line);
    if (run.transcript.length > TRANSCRIPT_MAX) run.transcript.splice(0, run.transcript.length - TRANSCRIPT_MAX);
    reporter.detail(line);
  };
  const step = (id: (typeof SSH_SETUP_STEPS)[number]['id']) => {
    reporter(id);
    say(`▸ ${SSH_SETUP_STEPS.find((s) => s.id === id)!.label}`);
  };
  const guard = <T>(p: Promise<T>) => untilCancelled(run.signal, p);
  const warnings: string[] = [];
  let session: SshSession | null = null;

  /** An interactive step in the setup pty; resolves with its exit code. */
  const inTerminal = async (spec: SpawnSpec): Promise<number> => {
    await deps.terminal.ensure(key, deps.home, spec);
    let off = () => {};
    const code = new Promise<number>((resolve) => {
      off = deps.terminal.onExit(key, resolve);
      const now = deps.terminal.status(key);
      if (now.status === 'exited') resolve(now.exitCode ?? 1);
    });
    ctx.progress('Answer any questions in the terminal below.', { terminal: { key } });
    try {
      return await guard(code);
    } finally {
      off();
    }
  };

  try {
    step('connect');
    // Not guarded: a cancel mid-open must still land the session here, so the
    // finally closes it and removes its control dir.
    session = await deps.openSession(input.dest);
    if (run.signal.aborted) throw new AppError('CONFLICT', CANCELLED);
    say(`Connecting to ${input.dest.target}${input.dest.port ? ` port ${input.dest.port}` : ''} — answer any prompt in the terminal`);
    if ((await inTerminal(session.connectSpec())) !== 0) throw fail('could not connect — check the destination and try again');
    say('Connected');

    step('check');
    // The probe reads the api base from stdin. Bounded: a wedged `podman info`
    // must not hold the run forever.
    const probed = await guard(session.run(deps.probeScript, `${deps.apiUrl}\n`, undefined, 30_000));
    if (probed.code !== 0) throw fail('could not check the machine');
    const facts = deps.parseProbe(probed.stdout);
    const refused = refusal(facts);
    if (refused) throw fail(refused);
    warnings.push(...boxWarnings(facts));
    const paired = facts.runner.pairedRunnerId;
    const mine = await guard(deps.cloud.listRunnerIds());
    const needsPair = !(paired && mine.includes(paired));
    const libc = facts.glibc ? `glibc ${facts.glibc}` : facts.musl ? 'musl' : 'libc unknown';
    say(`OS: ${facts.distro ?? facts.system} ${facts.machine}, ${libc}`);
    const linger = facts.linger === null ? 'unknown' : facts.linger ? 'on' : 'off';
    say(`${facts.podman.version ? `podman ${facts.podman.version}` : 'podman: not installed'} · systemd user session: ${facts.systemdUser ? 'yes' : 'no'} · linger: ${linger}`);
    const pairing = !paired ? 'not paired' : needsPair ? 'paired to another account' : 'paired to your account';
    say(`strado-runner: ${facts.runner.version ?? 'not installed'} · ${pairing}`);
    for (const w of warnings) say(`⚠ ${w}`);

    step('install');
    const feed = await guard(deps.feedVersion());
    const installed = facts.runner.version;
    // Installing what the feed serves can't help when that release itself
    // predates `pair --code -`: say so now, instead of installing it and then
    // asking for an upgrade that doesn't exist yet.
    if (needsPair && feed && tooOldToPair(feed) && (!installed || tooOldToPair(installed))) {
      throw fail(`the published runner (${feed}) can't pair over SSH yet — it needs runner 0.1.32 or newer`);
    }
    let installedVersion = installed;
    let install = true;
    if (installed && feed && installed === feed) {
      install = false;
      say(`already on ${installed}`);
    } else if (installed && (!SEMVER.test(installed) || (feed !== null && isNewer(feed, installed)))) {
      install = await run.ask(ctx, {
        kind: 'overwrite-install',
        message: `This box runs strado-runner ${installed}${feed ? `, and the current release is ${feed}` : ''}. Replace it?${
          needsPair && tooOldToPair(installed) ? ' It is too old to pair over SSH without the upgrade.' : ''}`,
      });
      if (!install) say(`keeping ${installed}`);
    } else if (installed && !feed) {
      install = false;
      say(`release feed unreachable; keeping ${installed}`);
    }
    if (install) {
      say(feed ? `Installing strado-runner ${feed}…` : 'Installing strado-runner…');
      const res = await guard(session.run(
        // The script installs from STRADO_API_URL: without it a dev or staging
        // api would fetch the script from itself but the runner from prod.
        // Downloaded first: piped, a failed download is an empty script that "succeeds".
        'read api; script=$(curl -fsSL "$api/install-runner.sh") || { echo "could not download the installer"; exit 1; }; '
          + 'printf "%s\\n" "$script" | STRADO_API_URL="$api" sh',
        `${deps.apiUrl}\n`,
        (line) => say(line),
        10 * 60_000,
      ));
      if (res.code !== 0) {
        // The installer names its reason on stderr, which run() does not stream.
        for (const line of res.stderr.split('\n')) if (line.trim()) say(line);
        throw fail('install failed — see the output above');
      }
      installedVersion = feed;
      say(feed ? `Installed ${feed}` : 'Installed');
    }
    const bin = `${facts.home}/.strado/runner/bin/strado-runner`;

    // `pair --code -` (code on stdin) arrived in 0.1.32; an older runner would
    // take "-" as the code.
    if (needsPair && installedVersion && tooOldToPair(installedVersion)) throw fail(TOO_OLD_TO_PAIR);

    step('pair');
    let runnerId: string;
    if (!needsPair) {
      runnerId = paired!;
      say(`Already paired to your account as ${runnerId}`);
    } else {
      let force = false;
      if (paired) {
        force = await run.ask(ctx, {
          kind: 'repair-other-account',
          message: 'This box is paired to another Strado account. Re-pair it to yours? Its stored logins are wiped.',
        });
        if (!force) throw fail('this box is paired to another account; left as it was');
      }
      const code = await guard(deps.cloud.mintPairCode());
      const argv = [bin, 'pair', '--code', '-', '--api', deps.apiUrl, ...(input.name ? ['--name', input.name] : []), ...(force ? ['--force'] : [])];
      const res = await guard(session.exec(argv, `${code}\n`, 60_000));
      const id = res.code === 0 ? /^runnerId=([A-Za-z0-9_-]{1,64})\s*$/m.exec(res.stdout)?.[1] : undefined;
      if (!id) throw fail('pairing failed on the box');
      runnerId = id;
      say(`Paired as ${runnerId}`);
    }

    step('service');
    if (!facts.systemdUser) {
      warnings.push('no systemd user session on this box: the runner will not survive logout or reboot');
      say('No systemd user session — service skipped, the runner is started directly');
    } else {
      const res = await guard(session.exec([bin, 'install-service'], undefined, 60_000));
      if (res.code !== 0) throw fail('could not install the runner service');
      say('Runner service installed');
      if (facts.linger === false) {
        const yes = await run.ask(ctx, {
          kind: 'linger',
          message: 'Keep the runner running after you log out? This enables linger for your user, which may ask for your sudo password.',
          command: LINGER_COMMAND,
        });
        if (yes) say('Enabling linger — answer any sudo prompt in the terminal');
        const ok = yes && (await inTerminal(session.ttySpec(LINGER_COMMAND))) === 0;
        if (!ok) warnings.push('linger is off: the runner stops when you log out of the box');
        say(ok ? 'Linger enabled' : 'Linger left off: the runner stops when you log out');
      }
    }

    step('podman');
    let sandboxes = true;
    if (podmanNeeded(facts)) {
      const command = podmanInstallCommand(facts);
      const yes = command !== null && await run.ask(ctx, {
        kind: 'podman',
        message: 'Sandboxes need podman 4.3 or newer on this box. Install it now? This runs with sudo.',
        command,
      });
      if (yes) say('Installing podman — answer any sudo prompt in the terminal');
      if (yes && (await inTerminal(session.ttySpec(command!))) === 0) {
        // The runner detects its container runtime once, at boot.
        // Without systemd a runner that is not up yet is started below.
        sandboxes = facts.systemdUser
          ? (await guard(session.run('systemctl --user restart strado-runner', undefined, undefined, 30_000))).code === 0
          : !(await guard(deps.cloud.isOnline(runnerId)));
        if (!sandboxes) warnings.push('podman is installed, but the runner could not be restarted: sandboxes stay off until you restart it');
        say(sandboxes ? 'podman installed — sandboxes on' : 'podman installed; sandboxes off until the runner is restarted');
      } else {
        sandboxes = false;
        warnings.push(command === null
          ? 'podman could not be installed automatically on this distro: sandboxes are off until you install podman 4.3+'
          : 'sandboxes are off: podman is not installed');
        say(command === null ? 'Sandboxes off: no automatic podman install for this distro' : 'Sandboxes off: podman not installed');
      }
    } else {
      say(facts.podman.version ? `podman ${facts.podman.version} found — sandboxes on` : 'Sandboxes on');
    }

    step('online');
    const log = `${facts.home}/.strado/runner/runner.log`;
    if (!facts.systemdUser && !(await guard(deps.cloud.isOnline(runnerId)))) {
      await guard(session.exec(['sh', '-c', 'nohup "$0" </dev/null >"$1" 2>&1 &', bin, log], undefined, 30_000));
    }
    const polls = Math.ceil(deps.pollTimeoutMs / deps.pollIntervalMs);
    for (let i = 0; ; i++) {
      if (await guard(deps.cloud.isOnline(runnerId))) break;
      say(`waiting for the runner to come online… (${i + 1})`);
      if (i >= polls) {
        throw fail(`runner did not come online in 2 minutes — check: ssh ${input.dest.target} ${
          facts.systemdUser ? 'journalctl --user -u strado-runner -n 50' : `tail -n 50 ${log}`}`);
      }
      await guard(deps.sleep(deps.pollIntervalMs));
    }

    const name = input.name ?? facts.hostname;
    say(`Online as ${name}`);
    await deps.recordHost(runnerId, {
      target: input.dest.target,
      port: input.dest.port,
      addedAt: new Date().toISOString(),
      lastInstallVersion: installedVersion,
    });
    return { runnerId, name, sandboxes, warnings };
  } catch (err) {
    // Our own fixed sentences only; anything else is a generic line.
    say(`✗ ${err instanceof AppError ? err.message : 'setup failed'}`);
    throw err;
  } finally {
    if (deps.terminal.status(key).status === 'running') deps.terminal.kill(key);
    await session?.close();
  }
}
