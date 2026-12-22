// Runs a coding agent's own program, for its plugin commands only. Never through
// a shell, with nobody to answer a question, and always with an end.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { exec } from '../../shell.js';
import { defaultShell } from '../platform.js';
import type { SkillAgentId } from '../skills/types.js';
import { maskSecrets } from './mask.js';

export const LABEL: Record<SkillAgentId, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', pi: 'Pi' };
/** An install can clone a whole repository. Tests shorten these. */
export const LIMITS = { change: 180_000, list: 20_000 };
const MAX_OUT = 64 * 1024 * 1024;
const PATH_KEPT_MS = 5 * 60_000;

export type Ran = { code: number; out: string; err: string };
/** Why it didn't work, in words for the person. */
export class PluginError extends Error {}

let asked: { shell: string; at: number; dirs: Promise<string[]> } | undefined;
/** The login shell's PATH first, as when an agent's tab starts; an app opened from the Dock has a short one. */
function dirs(): Promise<string[]> {
  const shell = defaultShell();
  if (asked?.shell !== shell || Date.now() - asked.at > PATH_KEPT_MS) {
    const own = () => (process.env.PATH ?? '').split(path.delimiter);
    asked = {
      shell, at: Date.now(),
      dirs: exec(shell, ['-l', '-c', '/usr/bin/env'], { timeoutMs: 10_000 })
        .then((r) => [...(/^PATH=(.*)$/m.exec(r.stdout)?.[1] ?? '').split(path.delimiter), ...own()], () => { asked = undefined; return own(); })
        .then((all) => [...new Set(all.filter((d) => path.isAbsolute(d)))]),
    };
  }
  return asked.dirs;
}

/** Settings that point an agent at another home than the one Strado lists, and what a Claude tab leaves behind. */
const DROPPED = ['CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR', 'OPENCODE_CONFIG_CONTENT', 'PI_CODING_AGENT_DIR'];

export async function runAgent(agent: SkillAgentId, home: string, args: string[], timeoutMs: number): Promise<Ran> {
  const all = await dirs();
  let file: string | undefined;
  for (const dir of all) {
    const at = path.join(dir, agent);
    if (await fs.access(at, fs.constants.X_OK).then(() => true, () => false)) { file = at; break; }
  }
  if (!file) { asked = undefined; throw new PluginError(`${LABEL[agent]} isn't installed on this machine.`); }

  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: home, PATH: all.join(path.delimiter), NO_COLOR: '1',
    // git and ssh must fail rather than ask.
    GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes',
    ...(agent === 'opencode' ? { XDG_CONFIG_HOME: path.join(home, '.config') } : {}),
  };
  for (const name of DROPPED) delete env[name];

  return new Promise((resolve, reject) => {
    // Its own group: no terminal to ask in, and what it started ends with it.
    const child = spawn(file, args, { cwd: home, env, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const said: Record<'out' | 'err', Buffer[]> = { out: [], err: [] };
    let size = 0;
    const stop = (why: string) => {
      clearTimeout(timer);
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
      child.stdout.destroy(); child.stderr.destroy();
      reject(new PluginError(why));
    };
    const timer = setTimeout(() => stop(`${LABEL[agent]} took more than ${wait(timeoutMs)}, so Strado stopped it. Check the list before you try again.`), timeoutMs);
    for (const [key, stream] of [['out', child.stdout], ['err', child.stderr]] as const) {
      stream.on('data', (b: Buffer) => { size += b.length; if (size > MAX_OUT) stop(`${LABEL[agent]} answered with more than Strado can read.`); else said[key].push(b); });
    }
    child.on('error', () => { clearTimeout(timer); reject(new PluginError(`${LABEL[agent]} couldn't be started.`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out: Buffer.concat(said.out).toString('utf8'), err: Buffer.concat(said.err).toString('utf8') });
    });
  });
}
const wait = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${Math.round(ms / 60_000)} minutes`);

/** One short text from a program, fit to show. */
export function tidy(text: string, home: string): string {
  const line = maskSecrets(text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').replace(/([a-z][a-z+]*:\/\/)[^\s/@]+@/gi, '$1'))
    .replaceAll(home, '~').replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim();
  return line.length > 400 ? `${line.slice(0, 400)}…` : line;
}

/** What a failed command said, without the stack trace and npm's log around it. */
export function reason(agent: SkillAgentId, { code, out, err }: Ran, home: string): string {
  const all = `${err}\n${out}`;
  if (/could not read Username|terminal prompts disabled|Permission denied \(publickey|Authentication failed|Repository not found|Host key verification failed/i.test(all)) {
    return "That address couldn't be opened. Either it doesn't exist, or git on this machine isn't signed in to it.";
  }
  if (/\bE404\b|404 Not Found/i.test(all)) return "There's no package with that name.";
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|Could not resolve host|Connection timed out/i.test(all)) return "It couldn't be downloaded: this machine couldn't reach the internet.";
  const lines = all.split('\n').filter((l) => l.trim() && !/^\s+at |^npm |^\s*[{}[\]]/.test(l));
  const line = lines.find((l) => /^\s*(?:\w*Error|fatal|error)\b/i.test(l)) ?? lines[lines.length - 1];
  const said = line && tidy(line.replace(/^\s*(?:\w*Error|fatal|error):\s*/i, ''), home);
  return said || `${LABEL[agent]} couldn't do it (it ended with code ${code}).`;
}
