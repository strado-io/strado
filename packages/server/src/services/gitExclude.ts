import fsp from 'node:fs/promises';
import path from 'node:path';
import { exec } from '../shell.js';

const known = new Map<string, string>();

/** A path git names for a worktree, asked once: opening a tab needs two, and
 * each git start costs over 20 ms. Asked again when the worktree or the path has gone. */
export async function gitPath(worktreePath: string, args: string[]): Promise<string> {
  const key = [worktreePath, ...args].join('\0');
  const there = (p: string) => fsp.stat(p).then(() => true, () => false);
  const had = known.get(key);
  if (had && await there(path.join(worktreePath, '.git')) && await there(path.dirname(had))) return had;
  const { stdout } = await exec('git', ['-C', worktreePath, 'rev-parse', ...args]);
  const at = path.resolve(worktreePath, stdout.trim());
  known.set(key, at);
  return at;
}

// Append `pattern` to the worktree's git info/exclude once. Best-effort:
// silently does nothing if this isn't a git worktree or git is unavailable.
export async function addGitExclude(worktreePath: string, pattern: string): Promise<void> {
  try {
    const excludePath = await gitPath(worktreePath, ['--git-path', 'info/exclude']);
    let current = '';
    try { current = await fsp.readFile(excludePath, 'utf8'); } catch { /* none yet */ }
    if (!current.split('\n').some((l) => l.trim() === pattern)) {
      const prefix = current === '' || current.endsWith('\n') ? '' : '\n';
      await fsp.appendFile(excludePath, `${prefix}${pattern}\n`);
    }
  } catch {
    // not a git repo / git unavailable — leave as-is
  }
}
