import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hooksDir } from './claudeHooks.js';
import { createFlagProbe } from './flagProbe.js';

// How an Antigravity tab starts (`agy`, checked against 1.6.2).
//
// - Its conversation: `agy --continue` also takes one from a parent or child
//   folder, so it can open another project's chat. Strado finds the id itself
//   and passes `--conversation`; an id that is gone only warns and starts fresh.
// - Strado's MCP server: agy has no flag for one, but reads
//   `.agents/mcp_config.json` in every folder of the session. `--add-dir` adds a
//   small folder of ours, so nothing in ~/.gemini or the worktree is written.
// - `--no-server`: with the "Shared Server" setting on, MCP servers run in a
//   process shared by every terminal, with whichever tab's identity started it.
// - Status: agy prints it (OSC 7501, antigravityStatus.ts).

export type AntigravityLaunch = {
  /** The worktree's last conversation (primary tab only). */
  conversation?: string | null;
  /** The folder that carries Strado's MCP server. */
  toolsDir?: string | null;
  /** This agy has `--no-server` (1.6.0+). */
  noServer?: boolean;
};

/** Set for every tab, so an agy typed in a Shell reports too. `brief` leaves the command or question out of the report. */
export const ANTIGRAVITY_ENV = { AGY_CLI_OSC7501: 'on', AGY_CLI_OSC7501_MESSAGES: 'brief' } as const;

export const ANTIGRAVITY_INSTALL = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';

const AGY_PATH = 'PATH="$PATH:$HOME/.local/bin"'; // the installer's folder, often not on PATH
const serverProbe = createFlagProbe(`sh -c '${AGY_PATH}; agy --help' 2>&1`, /--no-server\b/);
export const probeAntigravityServer = serverProbe.probe;
export const resetAntigravityProbe = serverProbe.reset;

const shq = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

/** The command a tab runs: `sh` finds agy and says how to get it when it isn't there (a runner, a container). */
export function antigravityCommand(launch: AntigravityLaunch, flags = ''): string {
  const start = `${AGY_PATH}; command -v agy >/dev/null || { echo "Antigravity is not installed on this machine. To install it: ${ANTIGRAVITY_INSTALL}"; exit 127; }; exec agy "$@"`;
  return `exec sh -c ${shq(start)} agy`
    + (launch.noServer ? ' --no-server' : '')
    + (launch.toolsDir ? ` --add-dir ${shq(launch.toolsDir)}` : '')
    + (launch.conversation ? ` --conversation=${launch.conversation}` : '')
    + flags;
}

/** `<home>/antigravity-tools`: only the MCP file. Rewritten when this install's path changes. */
export async function writeAntigravityTools(homeStateDir: string): Promise<string> {
  const dir = path.join(homeStateDir, 'antigravity-tools');
  const file = path.join(dir, '.agents', 'mcp_config.json');
  const text = JSON.stringify({ mcpServers: { strado: { command: 'node', args: [path.join(hooksDir(), 'strado-mcp.mjs')] } } }, null, 2);
  if (await fsp.readFile(file, 'utf8').catch(() => null) !== text) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, text);
  }
  return dir;
}

/** The newest conversation started in exactly this folder, or null. Read-only:
 * agy keeps an index of them, with each one's folders, its own first. */
export function lastAntigravityConversation(worktreePath: string, home: string): string | null {
  const root = path.join(home, '.gemini', 'antigravity-cli');
  const file = path.join(root, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return null;
  try {
    const at = pathToFileURL(fs.realpathSync(worktreePath)).href;
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite'); // as in intercomStore.ts
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = db.prepare(`SELECT conversation_id AS id, workspace_uris AS uris FROM conversation_summaries
        WHERE step_count > 0 AND parent_conversation_id = '' ORDER BY last_modified_time DESC`).all() as { id: string; uris: string }[];
      for (const { id, uris } of rows) {
        if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
        let first: unknown;
        try { first = (JSON.parse(uris) as unknown[])[0]; } catch { continue; }
        if (typeof first !== 'string' || !sameUri(first, at)) continue;
        if (!fs.existsSync(path.join(root, 'conversations', `${id}.db`)) || archived(root, id)) continue;
        return id;
      }
    } finally { db.close(); }
  } catch { /* another agy's layout, or no node:sqlite: start fresh */ }
  return null;
}

const sameUri = (a: string, b: string): boolean => {
  try { return decodeURIComponent(a) === decodeURIComponent(b); } catch { return a === b; }
};

function archived(root: string, id: string): boolean {
  try { return /\barchived:\s*true\b/.test(fs.readFileSync(path.join(root, 'annotations', `${id}.pbtxt`), 'utf8')); } catch { return false; }
}

/** Everything a tab's launch needs to know. Each part is best-effort: a tab always opens. */
export async function prepareAntigravity(o: { homeStateDir: string; home: string; worktreePath: string; sessionId: string }): Promise<AntigravityLaunch> {
  const [noServer, toolsDir] = await Promise.all([probeAntigravityServer(), writeAntigravityTools(o.homeStateDir).catch(() => null)]);
  return { noServer, toolsDir, conversation: o.sessionId === '1' ? lastAntigravityConversation(o.worktreePath, o.home) : null };
}
