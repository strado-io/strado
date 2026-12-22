import path from 'node:path';
import { hooksDir } from './claudeHooks.js';
import { createFlagProbe, FLAG_RECHECK_MS } from './flagProbe.js';

// OpenCode 2.x runs every TUI against one shared background service
// (`opencode serve --service`), and that service — not the tab — spawns MCP
// servers and plugins. They inherit the service's environment, so the
// `strado` MCP never sees the tab's STRADO_AGENT_TOKEN and every intercom tool
// answers UNAUTHENTICATED (and whichever tab started the service would leak
// its identity to all the others). `--standalone` gives each tab a private
// server that inherits the tab's environment. OpenCode 1.x has no service
// and no such flag, so the flag is added only when `opencode --help` lists it.

/** Registers this server's `strado` MCP for OpenCode through the tab's
 * environment, never through the user's global config. A value the user
 * already exported is kept; only `mcp.strado` is set (it also replaces a
 * stale global `strado` entry pointing at another install or worktree). */
export function opencodeConfigContent(existing: string | undefined): string {
  let base: Record<string, unknown> = {};
  if (existing) {
    try {
      const parsed = JSON.parse(existing);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed;
    } catch { /* not JSON: OpenCode would reject it anyway; ours replaces it */ }
  }
  const mcp = base.mcp && typeof base.mcp === 'object' && !Array.isArray(base.mcp) ? base.mcp as Record<string, unknown> : {};
  return JSON.stringify({
    ...base,
    mcp: { ...mcp, strado: { type: 'local', command: ['node', path.join(hooksDir(), 'strado-mcp.mjs')], enabled: true } },
  });
}

const standalone = createFlagProbe('opencode --help 2>&1', /--standalone\b/);
export const OPENCODE_RECHECK_MS = FLAG_RECHECK_MS;

/** Whether the installed OpenCode has `--standalone`. Callers await it before
 * building an OpenCode spawn spec. */
export const probeOpencodeStandalone = standalone.probe;

/** The probe's settled answer (false until it has run). */
export const opencodeStandaloneKnown = standalone.known;

/** Tests only. */
export const resetOpencodeProbe = standalone.reset;
