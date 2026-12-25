import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addGitExclude, gitPath } from './gitExclude.js';

const HOOK_EVENTS: Record<string, 'working' | 'waiting' | 'idle'> = {
  SessionStart: 'idle',
  UserPromptSubmit: 'working',
  Notification: 'waiting',
  Stop: 'idle',
};

/** Where the hook scripts live on THIS host. Exported because a sandbox
 * bind-mounts it into the container at the same absolute path: the settings
 * file below writes `node "<hooksDir>/claude-status-hook.mjs"`, and that
 * command has to resolve on both sides of the container wall. */
export function hooksDir(): string {
  // Packaged desktop builds ship hooks/ next to the server bundle and point
  // STRADO_HOOKS_DIR at it; dev resolves from src/services (or dist/services)
  // up to the package root.
  if (process.env.STRADO_HOOKS_DIR) return path.resolve(process.env.STRADO_HOOKS_DIR);
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../hooks');
}

export function codexNotifyScriptPath(): string {
  return path.join(hooksDir(), 'codex-notify-hook.mjs');
}

export function opencodePluginSourcePath(): string {
  return path.join(hooksDir(), 'strado-opencode-status.js');
}

/** Pi loads extensions from an explicit path (`pi -e <path>`), so unlike Claude
 * and OpenCode there is nothing to install into the worktree — the launch
 * command just points at this file. */
export function piExtensionPath(): string {
  return path.join(hooksDir(), 'strado-pi-status.ts');
}

// OpenCode auto-loads plugins from `.opencode/plugin/` in the project dir.
// Copy our status plugin there so opencode picks it up; git-exclude `.opencode`
// so it never shows up in the user's `git status`. Best-effort.
// `v2`: OpenCode 2 is installed; an OpenCode 1 may not even start on the whole file.
const OPENCODE_2_PART = '// ==== OPENCODE 2 ====';
async function writeIfChanged(file: string, contents: string): Promise<void> {
  if (await fsp.readFile(file, 'utf8').catch(() => null) !== contents) await fsp.writeFile(file, contents);
}

export async function installOpencodePlugin(worktreePath: string, v2: boolean): Promise<void> {
  const src = opencodePluginSourcePath();
  const pluginDir = path.join(worktreePath, '.opencode', 'plugin');
  await fsp.mkdir(pluginDir, { recursive: true });
  const both = await fsp.readFile(src, 'utf8');
  const contents = v2 ? both : both.split(OPENCODE_2_PART)[0]!;
  await writeIfChanged(path.join(pluginDir, 'strado-opencode-status.js'), contents);
  await addGitExclude(worktreePath, '.opencode/');
}

const HOOK_SCRIPT_NAME = 'claude-status-hook.mjs';

/** The command written into a worktree's Claude settings. Deliberately a
 * machine-independent constant: the script path and port come from the PTY
 * env (`sessionEnv`), so the entry never goes stale when the worktree or
 * install that wrote it disappears, two Strado instances never overwrite
 * each other's path, and a session that is not under Strado no-ops. */
export function claudeHookCommand(status: 'working' | 'waiting' | 'idle'): string {
  // sessionEnv sets STRADO_STATUS_PORT whenever it sets STRADO_CLAUDE_HOOK, and
  // the script itself falls back to 7777 on an empty port argument.
  return `[ -n "$STRADO_CLAUDE_HOOK" ] && [ -f "$STRADO_CLAUDE_HOOK" ] && node "$STRADO_CLAUDE_HOOK" ${status} "$STRADO_STATUS_PORT" || true`;
}

/** Mission control's hook (claude-agent-hook.mjs), found beside the status
 * hook by the same env: the box's approvals and each agent's live tool line. */
export function claudeAgentHookCommand(mode: 'permission' | 'tool' | 'stop'): string {
  return `[ -n "$STRADO_CLAUDE_HOOK" ] && [ -f "\${STRADO_CLAUDE_HOOK%/*}/claude-agent-hook.mjs" ] && node "\${STRADO_CLAUDE_HOOK%/*}/claude-agent-hook.mjs" ${mode} "$STRADO_STATUS_PORT" || true`;
}

type HookEntry = { hooks?: unknown };
type HookSpec = { type: 'command'; command: string; timeout?: number; async?: boolean };

/** Every hook Strado writes, per event. PermissionRequest waits for the box
 * (Claude's own dialog shows meanwhile); the activity hooks run in the
 * background so they never slow a tool call. */
function desiredHooks(): Record<string, HookSpec[]> {
  const out: Record<string, HookSpec[]> = {};
  for (const [event, status] of Object.entries(HOOK_EVENTS)) out[event] = [{ type: 'command', command: claudeHookCommand(status) }];
  out.PermissionRequest = [{ type: 'command', command: claudeAgentHookCommand('permission'), timeout: 600 }];
  out.PreToolUse = [{ type: 'command', command: claudeAgentHookCommand('tool'), async: true }];
  out.Stop!.push({ type: 'command', command: claudeAgentHookCommand('stop'), async: true });
  return out;
}

function isStradoStatusHook(h: unknown): boolean {
  return typeof (h as { command?: unknown })?.command === 'string'
    && ((h as { command: string }).command.includes(HOOK_SCRIPT_NAME)
      || (h as { command: string }).command.includes('claude-agent-hook.mjs')
      || (h as { command: string }).command.includes('STRADO_CLAUDE_HOOK'));
}

const sameSpec = (h: unknown, spec: HookSpec) => JSON.stringify(h) === JSON.stringify(spec);

/** Drops every Strado hook group that is not exactly one of `current` —
 * legacy path-baked entries, or an older form of ours. Foreign hooks are
 * kept. Returns whether anything was removed. */
function pruneStradoHooks(entries: unknown[], current: HookSpec[]): { kept: unknown[]; removed: boolean } {
  let removed = false;
  const kept = entries.filter((g) => {
    const hooks = (g as HookEntry)?.hooks;
    if (!Array.isArray(hooks)) return true;
    const stale = hooks.some((h) => isStradoStatusHook(h) && !current.some((spec) => sameSpec(h, spec)));
    if (stale) removed = true;
    return !stale;
  });
  return { kept, removed };
}

/** The parsed settings; {} when there is no file, or an empty one. null when there is one we
 * can't read or parse: it is the user's, so it must be left as it is. */
async function readSettings(settingsPath: string): Promise<Record<string, any> | null> {
  try {
    const raw = await fsp.readFile(settingsPath, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null;
  }
}

/** A hook whose command still bakes in a filesystem path — the pre-constant
 * form. The current constant form (using `$STRADO_CLAUDE_HOOK`) is NOT stale
 * here: unlike a per-worktree settings file, the main checkout is not being
 * rewritten with a fresh command by this install, so its own valid constant
 * hook (e.g. because the main checkout is itself a Strado worktree) must
 * survive. */
function isLegacyPathBakedHook(h: unknown): boolean {
  const command = (h as { command?: unknown })?.command;
  return typeof command === 'string' && command.includes(HOOK_SCRIPT_NAME) && !command.includes('STRADO_CLAUDE_HOOK');
}

function pruneLegacyPathBakedHooks(entries: unknown[]): { kept: unknown[]; removed: boolean } {
  let removed = false;
  const kept = entries.filter((g) => {
    const hooks = (g as HookEntry)?.hooks;
    if (!Array.isArray(hooks)) return true;
    const stale = hooks.some((h) => isLegacyPathBakedHook(h));
    if (stale) removed = true;
    return !stale;
  });
  return { kept, removed };
}

/** Claude Code merges the MAIN checkout's `.claude/settings.local.json` into
 * sessions started in any of its linked worktrees, so a legacy entry there
 * fires in every worktree while the per-worktree installer never sees it.
 * Purge only legacy path-baked Strado hooks from that file — never the current
 * constant-hook form, which may be legitimately present if the main checkout
 * is itself a Strado worktree. Add nothing; touch nothing else. Best-effort:
 * not a git repo, not a linked worktree, no file → return. */
async function pruneMainCheckoutHooks(worktreePath: string): Promise<void> {
  let commonDir: string;
  try {
    commonDir = await gitPath(worktreePath, ['--path-format=absolute', '--git-common-dir']);
  } catch {
    return;
  }
  const mainCheckout = path.dirname(commonDir);
  if (path.resolve(mainCheckout) === path.resolve(worktreePath)) return;
  const settingsPath = path.join(mainCheckout, '.claude', 'settings.local.json');
  const settings = await readSettings(settingsPath);
  if (!settings || !settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) return;

  let changed = false;
  for (const event of Object.keys(settings.hooks)) {
    const entries = settings.hooks[event];
    if (!Array.isArray(entries)) continue;
    const { kept, removed } = pruneLegacyPathBakedHooks(entries);
    if (removed) {
      settings.hooks[event] = kept;
      changed = true;
    }
  }
  if (!changed) return;
  await fsp.writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n');
}

export async function installClaudeHooks(worktreePath: string): Promise<void> {
  const claudeDir = path.join(worktreePath, '.claude');
  const settingsPath = path.join(claudeDir, 'settings.local.json');

  const settings = await readSettings(settingsPath);
  if (!settings) return pruneMainCheckoutHooks(worktreePath).catch(() => undefined);
  if (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) settings.hooks = {};

  for (const [event, specs] of Object.entries(desiredHooks())) {
    const existing = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const { kept } = pruneStradoHooks(existing, specs);
    for (const spec of specs) {
      const already = kept.some(
        (g) => Array.isArray((g as HookEntry)?.hooks) && ((g as HookEntry).hooks as unknown[]).some((h) => sameSpec(h, spec)),
      );
      if (!already) kept.push({ hooks: [spec] });
    }
    settings.hooks[event] = kept;
  }

  await fsp.mkdir(claudeDir, { recursive: true });
  await writeIfChanged(settingsPath, JSON.stringify(settings, null, 2) + '\n');

  // The file is created by us (before Claude runs), so Claude's own auto-ignore
  // never triggers. Add it to the worktree's git exclude so it doesn't pollute
  // `git status`. Best-effort: silently skip if this isn't a git worktree.
  await addGitExclude(worktreePath, '.claude/settings.local.json');

  await pruneMainCheckoutHooks(worktreePath).catch(() => undefined);
}
