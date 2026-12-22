// The hook format Claude Code started and Codex shares:
//   { "PreToolUse": [ { "matcher": "Bash", "hooks": [ { "type": "command", … } ] } ] }
import crypto from 'node:crypto';
import type { AgentHook } from './types.js';
import { whenText } from './events.js';
import { maskSecrets } from './mask.js';
import { isObj, list, str, type Obj } from './read.js';

/** One entry, with its place in the file: the agents name hooks by it. */
export type RawHook = { event: string; group: number; index: number; type: string; matcher?: string; command: string };

/** Every script Strado puts in an agent's config, and the variable its Claude
 * entries find them by (services/claudeHooks.ts, services/agentSpawn.ts). */
const STRADO = /STRADO_CLAUDE_HOOK|(?:claude-status-hook|claude-agent-hook|codex-notify-hook)\.mjs|strado-opencode-status\.js|strado-pi-status\.ts/;
export const isStrados = (text: string): boolean => STRADO.test(text);

const MAX_HOOKS = 1000;
const word = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
  return /^[\w@%+=:,./${}-]+$/.test(s) ? s : `'${s}'`;
};

/** What it runs, as one line. */
function commandText(h: Obj, type: string): string | undefined {
  if (type === 'command') {
    const command = str(h.command);
    return command && [command, ...(Array.isArray(h.args) ? h.args.map(word) : [])].join(' ');
  }
  if (type === 'http') return str(h.url) && `POST ${str(h.url)}`;
  if (type === 'mcp_tool') return str(h.tool) && `MCP tool ${str(h.tool)}${str(h.server) ? ` from ${str(h.server)}` : ''}`;
  if (type === 'prompt') return str(h.prompt) && `Ask the model: ${str(h.prompt)}`;
  if (type === 'agent') return str(h.prompt) && `Ask a helper agent: ${str(h.prompt)}`;
  return undefined;
}

export function readHooks(map: unknown): RawHook[] {
  const out: RawHook[] = [];
  if (!isObj(map)) return out;
  for (const [event, groups] of Object.entries(map)) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((g, group) => {
      if (!isObj(g) || !Array.isArray(g.hooks)) return;
      const tools = str(g.matcher) === '*' ? undefined : str(g.matcher);
      g.hooks.forEach((h, index) => {
        if (!isObj(h) || out.length >= MAX_HOOKS) return;
        const type = str(h.type) ?? 'command';
        const command = commandText(h, type);
        if (!command) return;
        const only = [tools, str(h.if) && `if ${str(h.if)}`].filter(Boolean).join(', ');
        out.push({ event, group, index, type, command, ...(only ? { matcher: only } : {}) });
      });
    });
  }
  return out;
}

export function toHook(raw: RawHook, at: Pick<AgentHook, 'agent' | 'owner' | 'file'> & { from?: string }): AgentHook {
  const strados = isStrados(raw.command);
  // The unmasked command stays out of the id's reach: only its place is hashed.
  const id = crypto.createHash('sha1').update([at.agent, at.file, at.from ?? '', raw.event, raw.group, raw.index].join('\0')).digest('hex').slice(0, 16);
  return {
    id, agent: at.agent, event: raw.event, when: whenText(raw.event),
    ...(raw.matcher ? { matcher: maskSecrets(raw.matcher) } : {}),
    command: maskSecrets(raw.command),
    owner: strados ? 'strado' : at.owner,
    ...(at.from && !strados ? { from: at.from } : {}),
    file: at.file,
  };
}

/** Hooks a plugin declares in its manifest: files, inline maps, or a list of both. */
export const declared = (v: unknown): (string | Obj)[] => list(v).filter((x): x is string | Obj => typeof x === 'string' || isObj(x));
