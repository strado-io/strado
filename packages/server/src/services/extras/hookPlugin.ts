// OpenCode and Pi run code at these moments, not commands, so for them Strado
// installs a small plugin of its own (packages/server/hooks/agent-hooks). It is
// there only while the person has a hook there, next to the list it reads:
//   { "hooks": [ { "moment": "before-tool", "tools": "shell", "command": "…" } ] }
import fs from 'node:fs/promises';
import path from 'node:path';
import { hooksDir } from '../claudeHooks.js';
import { LABELS, Refusal } from '../mcpServers/values.js';
import type { AgentHook, HookMoment, HookTools } from './types.js';
import { EVENT } from './moments.js';
import { toHook, type RawHook } from './hooks.js';
import { isObj, list, str, type Obj, type Reader } from './read.js';

export type PluginAgent = 'opencode' | 'pi';
const FOLDER: Record<PluginAgent, string[]> = { opencode: ['.config', 'opencode', 'plugin'], pi: ['.pi', 'agent', 'extensions'] };
const NAME = 'strado-hooks';
const OURS = '// Written by Strado';

const codeFile = (home: string, agent: PluginAgent) => path.join(home, ...FOLDER[agent], `${NAME}.js`);
export const listFile = (home: string, agent: PluginAgent): string => path.join(home, ...FOLDER[agent], `${NAME}.json`);
export const isHookPlugin = (home: string, file: string): boolean => file === codeFile(home, 'opencode') || file === codeFile(home, 'pi');

/** The list as hooks like any other; the position in it is the index. */
export function savedHooks(root: Obj | undefined): (RawHook & { tools?: HookTools })[] {
  return list(root?.hooks).flatMap((h, index) => {
    const command = isObj(h) && str(h.command);
    if (!isObj(h) || !command || typeof h.moment !== 'string' || !Object.hasOwn(EVENT, h.moment)) return [];
    const tools = h.tools === 'edit' || h.tools === 'shell' ? h.tools : 'any';
    return [{ event: EVENT[h.moment as HookMoment], group: 0, index, type: 'command', command, plain: true as const, tools }];
  });
}

export async function pluginHooks(r: Reader, agent: PluginAgent): Promise<AgentHook[]> {
  const file = listFile(r.home, agent);
  const saved = savedHooks(await r.json(file));
  if (saved.length && !(await r.isFile(codeFile(r.home, agent)))) r.problems.add(`${LABELS[agent]} can't run the hooks in ${r.show(file)}: Strado's plugin for them is gone. Change or add one to put it back.`);
  return saved.map(({ tools, ...raw }) => {
    const hook = toHook(raw, { agent, owner: 'you', file }, true);
    return hook.tools ? { ...hook, tools } : hook;
  });
}

/** `v2`: OpenCode 2 is installed; an early OpenCode 1 doesn't start on what that needs. */
async function code(agent: PluginAgent, v2: boolean): Promise<string> {
  const parts = agent === 'pi' ? ['run.js', 'pi.js'] : ['run.js', 'opencode.js', v2 ? 'opencode2-export.js' : 'opencode1-export.js'];
  return (await Promise.all(parts.map((p) => fs.readFile(path.join(hooksDir(), 'agent-hooks', p), 'utf8')))).join('');
}

/** Puts the plugin in place. Answers whether it is new there. */
export async function installHookPlugin(home: string, agent: PluginAgent, v2: boolean): Promise<boolean> {
  const file = codeFile(home, agent);
  const [now, next] = await Promise.all([fs.readFile(file, 'utf8').catch(() => null), code(agent, v2)]);
  if (now === next) return false;
  if (now !== null && !now.startsWith(OURS)) throw new Refusal(`${LABELS[agent]} already has a plugin of yours called ${NAME}. Rename it first.`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Renamed into place: OpenCode reads it again the moment it changes.
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, next);
  await fs.rename(temp, file);
  return now === null;
}

/** With the last hook gone, nothing of Strado's stays behind. */
export async function removeHookPlugin(home: string, agent: PluginAgent, withList = true): Promise<void> {
  const file = codeFile(home, agent);
  if ((await fs.readFile(file, 'utf8').catch(() => '')).startsWith(OURS)) await fs.rm(file, { force: true });
  if (withList) await fs.rm(listFile(home, agent), { force: true });
}

/** Before an agent starts: the plugin that fits this Strado and this OpenCode, if it is in use. */
export async function refreshHookPlugin(home: string, agent: PluginAgent, v2: () => Promise<boolean>): Promise<void> {
  if (await fs.access(codeFile(home, agent)).then(() => true, () => false)) await installHookPlugin(home, agent, agent === 'opencode' && await v2());
}
