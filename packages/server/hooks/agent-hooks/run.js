// Written by Strado (Settings → Coding agents → Hooks), and removed with the last hook.
// This agent has no setting for hooks, so this runs the commands listed in
// strado-hooks.json beside it. Change them in Strado, or in that file.
//
// Strado puts this part and one agent's part together (services/extras/hookPlugin.ts).
// Each command gets JSON on stdin, like Claude Code's hooks. Before a tool, exit
// code 2 stops the tool and stderr says why. Nothing here may hang or crash the
// agent: every command has a time limit, and every error is swallowed.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const LIMIT_MS = 60_000;
const EVENTS = { start: 'SessionStart', message: 'UserPromptSubmit', 'before-tool': 'PreToolUse', permission: 'PermissionRequest', 'after-tool': 'PostToolUse', finish: 'Stop', end: 'SessionEnd' };
const TOOLS = { edit: ['edit', 'write', 'patch', 'apply_patch', 'multiedit'], shell: ['bash', 'shell', 'powershell'] };

// Read each time, so a change counts at once.
function wanted(moment, tool) {
  // A hook that starts an agent would set off itself.
  if (process.env.STRADO_HOOK) return [];
  try {
    const { hooks } = JSON.parse(readFileSync(new URL('./strado-hooks.json', import.meta.url), 'utf8'));
    return hooks.filter((h) => h.moment === moment && typeof h.command === 'string' && (!h.tools || h.tools === 'any' || TOOLS[h.tools]?.includes(tool)));
  } catch {
    return [];
  }
}

/** Answers with the reason when the command exits with code 2. */
function run(command, input, wait, signal) {
  return new Promise((resolve) => {
    try {
      const child = spawn(command, {
        shell: true,
        cwd: input.cwd,
        env: { ...process.env, STRADO_HOOK: '1' },
        // Its own group, so that all of it can be stopped, and away from the agent's screen.
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'ignore', wait ? 'pipe' : 'ignore'],
      });
      let why = '';
      const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
      const timer = setTimeout(stop, LIMIT_MS);
      const done = (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        child.stderr?.destroy();
        resolve(code === 2 ? why.trim() || 'A hook stopped this.' : undefined);
      };
      child.on('error', () => done());
      child.on('close', done);
      // Something it left running can hold stderr open.
      child.on('exit', (code) => setTimeout(done, 200, code));
      child.stderr?.on('data', (d) => { if (why.length < 10_000) why += d; });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(input));
      signal?.addEventListener('abort', stop, { once: true });
      if (!wait) { timer.unref(); child.unref(); }
    } catch {
      resolve(undefined);
    }
  });
}

/** Runs the hooks for a moment. The agent only waits for the ones around a tool. */
async function fire(moment, input, signal) {
  const wait = moment === 'before-tool' || moment === 'after-tool';
  const why = await Promise.all(wanted(moment, input.tool_name).map((h) => run(h.command, { hook_event_name: EVENTS[moment], ...input }, wait, signal)));
  return why.find(Boolean);
}
