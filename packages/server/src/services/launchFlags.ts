import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors.js';
import { AGENT_MODES, type AgentMode } from './terminalManager.js';
import { withFileLock } from './agentConfig/engine.js';

// The flags a person wants an agent started with (Settings → Coding agents →
// "When a tab opens"), kept as typed. They reach a login shell's `-c`, so they
// are split into words here and each is quoted: nothing in them is run or
// expanded by the shell.

export type LaunchFlags = Record<AgentMode, string>;
const MAX = 2_000;

/** Flags a tab can't work with, and what to say. Strado picks the conversation itself. */
const CONVERSATION = 'Strado chooses which conversation a tab opens';
const ENDS = 'the tab would close at once';
const PRINT_ONLY = 'it only works without a tab';
const REFUSED: Record<AgentMode, Record<string, string>> = {
  claude: {
    '-p': ENDS, '--print': ENDS, '-h': ENDS, '--help': ENDS, '-v': ENDS, '--version': ENDS, '--bg': ENDS, '--background': ENDS,
    '-c': CONVERSATION, '--continue': CONVERSATION, '-r': CONVERSATION, '--resume': CONVERSATION, '--session-id': CONVERSATION,
  },
  codex: { '-h': ENDS, '--help': ENDS, '-V': ENDS, '--version': ENDS, '-C': 'the tab runs in its own worktree', '--cd': 'the tab runs in its own worktree' },
  opencode: {
    '-h': ENDS, '--help': ENDS, '-v': ENDS, '--version': ENDS,
    '-c': CONVERSATION, '--continue': CONVERSATION, '-s': CONVERSATION, '--session': CONVERSATION,
    '--standalone': 'Strado adds it itself', '--server': 'each tab has its own server',
  },
  pi: { '-h': ENDS, '--help': ENDS, '-v': ENDS, '--version': ENDS, '-p': ENDS, '--print': ENDS, '-c': CONVERSATION, '--continue': CONVERSATION, '-r': CONVERSATION, '--resume': CONVERSATION },
  antigravity: {
    '-h': ENDS, '--help': ENDS, '--version': ENDS, '-p': ENDS, '--print': ENDS, '--prompt': ENDS,
    '-c': CONVERSATION, '--continue': CONVERSATION, '-r': CONVERSATION, '--resume': CONVERSATION, '--conversation': CONVERSATION,
    '-i': 'every new tab would send that message', '--prompt-interactive': 'every new tab would send that message',
    '--hub': 'the tab shows the terminal version', '--hub-port': 'the tab shows the terminal version',
    '--server': 'each tab has its own server', '--no-server': 'Strado adds it itself',
    '--remote-agent': 'the tab runs in its own worktree',
    '--input-format': PRINT_ONLY, '--output-format': PRINT_ONLY, '--json-schema': PRINT_ONLY, '--print-timeout': PRINT_ONLY, '--disable-slash-commands': PRINT_ONLY,
  },
};

/** Words as a shell would split them: spaces separate, quotes and backslashes keep. */
export function splitFlags(text: string): string[] {
  const bad = (why: string) => new AppError('VALIDATION', why);
  if (text.length > MAX) throw bad('That is too long.');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) throw bad('Put everything on one line.');
  const words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && /["\\]/.test(text[i + 1] ?? '')) word += text[++i]!;
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; word ??= ''; }
    else if (c === '\\') {
      if (i + 1 >= text.length) throw bad('There is nothing after the last backslash.');
      word = (word ?? '') + text[++i]!;
    } else if (c === ' ') { if (word !== null) words.push(word); word = null; }
    else word = (word ?? '') + c;
  }
  if (quote) throw bad('A quote is not closed.');
  if (word !== null) words.push(word);
  return words;
}

/** Throws, in words for the person, when an agent can't start a tab with these. */
export function checkFlags(mode: AgentMode, text: string): string[] {
  const words = splitFlags(text);
  if (words.length && !words[0]!.startsWith('-')) throw new AppError('VALIDATION', `Flags start with a dash: "${words[0]}" does not.`);
  for (const w of words) {
    if (w === '--') throw new AppError('VALIDATION', 'A lone "--" is not allowed: what follows would be read as a prompt.');
    const flag = w.split('=')[0]!;
    // agy reads one dash and two the same: `-print` is `--print`.
    const why = REFUSED[mode][flag] ?? (mode === 'antigravity' && /^-[^-]/.test(flag) ? REFUSED[mode][`-${flag}`] : undefined);
    if (why) throw new AppError('VALIDATION', `${flag} can't be used here: ${why}.`);
  }
  return words;
}

const quoted = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`;

const file = (home: string) => path.join(home, 'launch-flags.json');

/** What is saved; a missing or damaged file means no flags, never a tab that won't open. */
export async function readLaunchFlags(home: string): Promise<LaunchFlags> {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await fsp.readFile(file(home), 'utf8'));
    if (parsed && typeof parsed === 'object') saved = parsed as Record<string, unknown>;
  } catch { /* none yet */ }
  return Object.fromEntries(AGENT_MODES.map((m) => [m, typeof saved[m] === 'string' ? saved[m] : ''])) as LaunchFlags;
}

export async function saveLaunchFlags(home: string, mode: AgentMode, text: string): Promise<LaunchFlags> {
  const flags = text.trim();
  checkFlags(mode, flags);
  return withFileLock(file(home), async () => {
    const next = { ...await readLaunchFlags(home), [mode]: flags };
    await fsp.mkdir(home, { recursive: true });
    const tmp = `${file(home)}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(next, null, 2), { mode: 0o600 }); // a flag may carry a key
    await fsp.rename(tmp, file(home));
    return next;
  });
}

/** Ready for the launch command: '' or " '--flag' 'value'". */
export async function launchFlagsFor(home: string, mode: AgentMode | 'shell'): Promise<string> {
  if (mode === 'shell') return '';
  try { return checkFlags(mode, (await readLaunchFlags(home))[mode]).map((w) => ` ${quoted(w)}`).join(''); }
  catch { return ''; } // edited by hand into something a tab can't start with
}
