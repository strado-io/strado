// Adding, changing and removing the person's own hooks: ~/.claude/settings.json,
// ~/.codex/hooks.json (and [hooks] in config.toml, for one that is there), and
// the list Strado's plugin reads for OpenCode and Pi. Never a project's file, a
// plugin's, or one of Strado's own hooks.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../../errors.js';
import { editDoc, type File } from '../mcpServers/files.js';
import { setJson } from '../mcpServers/jsonEdit.js';
import { LABELS, Refusal } from '../mcpServers/values.js';
import type { SkillAgentId } from '../skills/types.js';
import { APPROVE, approved, record, recorded, sourcesOf } from './codexTrust.js';
import { cutTomlHook, setTomlCommand, setTomlMatcher } from './codexToml.js';
import { hookId, isStrados, readHooks, type RawHook } from './hooks.js';
import { installHookPlugin, listFile, removeHookPlugin, savedHooks, type PluginAgent } from './hookPlugin.js';
import { maskSecrets } from './mask.js';
import { EVENT, forMoment, matcherFor, MOMENTS, momentOf, toolsOf } from './moments.js';
import { isObj, obj, Reader, type Obj } from './read.js';
import { parseToml } from './toml.js';
import type { ExtraChange, ExtraResult, HookEdit, HookMoment, HookTools, NewHook } from './types.js';

/** `opencode2`: whether the OpenCode that is installed is version 2. */
export type HookContext = { home: string; opencode2: () => Promise<boolean> };
type Own = { id: string; file: File; raw: RawHook; tools?: HookTools };
type Step = { path: (string | number)[]; value: unknown };

const AGENTS: SkillAgentId[] = ['claude', 'codex', 'opencode', 'pi'];
const isPlugin = (agent: SkillAgentId): agent is PluginAgent => agent === 'opencode' || agent === 'pi';
const claudeFile = (home: string): File => ({ path: path.join(home, '.claude', 'settings.json'), format: 'json' });
const codexFile = (home: string): File => ({ path: path.join(home, '.codex', 'hooks.json'), format: 'json' });
const codexToml = (home: string): File => ({ path: path.join(home, '.codex', 'config.toml'), format: 'toml' });
const pluginFile = (home: string, agent: PluginAgent): File => ({ path: listFile(home, agent), format: 'json' });
const UNSAFE = 'can’t be changed safely. Change it in the file';

/** One after another: each looks at the files the one before it wrote. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => undefined);
  return next;
}

// ---- What is there

const hooksIn = (agent: SkillAgentId, file: File, root: Obj | undefined): Own[] => {
  const raws: (RawHook & { tools?: HookTools })[] = isPlugin(agent) ? savedHooks(root) : readHooks(root?.hooks);
  return raws.filter((raw) => raw.plain && !isStrados(raw.command)).map(({ tools, ...raw }) => {
    const moment = momentOf(raw.event);
    const which = !moment || raw.narrowed ? undefined : isPlugin(agent) ? forMoment(moment, tools) : toolsOf(agent, moment, raw.on);
    return { id: hookId(raw, { agent, file: file.path }), file, raw, ...(which ? { tools: which } : {}) };
  });
};

/** The person's own hooks of one agent, and Codex's config, which says what is approved. */
async function read(home: string, agent: SkillAgentId): Promise<{ hooks: Own[]; root: Obj; config: Obj; problem?: string }> {
  const r = new Reader(home);
  const file = agent === 'claude' ? claudeFile(home) : agent === 'codex' ? codexFile(home) : pluginFile(home, agent);
  const root = await r.json(file.path);
  const config = agent === 'codex' ? await r.toml(codexToml(home).path) : undefined;
  const problem = [...r.problems][0]?.replace(/, so what's in it isn't shown\.$/, '. Fix it first, then try again.');
  return {
    hooks: [...hooksIn(agent, file, root), ...(agent === 'codex' ? hooksIn(agent, codexToml(home), config) : [])],
    root: root ?? {}, config: config ?? {}, ...(problem ? { problem } : {}),
  };
}
async function find(home: string, id: string): Promise<{ agent: SkillAgentId; hook: Own }> {
  for (const agent of AGENTS) {
    const hook = (await read(home, agent)).hooks.find((h) => h.id === id);
    if (hook) return { agent, hook };
  }
  throw new AppError('NOT_FOUND', 'That hook has changed or isn’t there any more. Look at the list again.');
}
const twin = (hooks: Own[], moment: HookMoment | undefined, tools: HookTools | undefined, command: string, but?: string): Own | undefined =>
  hooks.find((h) => h.id !== but && !h.raw.narrowed && momentOf(h.raw.event) === moment && h.tools === tools && h.raw.command === command
    // Without `tools`, a matcher is a rule of the person's own.
    && (!!tools || !h.raw.on || h.raw.on === '*'));

// ---- Writing

function setIn(root: Obj, { path: where, value }: Step): void {
  let at = root as Record<string | number, unknown>;
  for (const k of where.slice(0, -1)) at = (at[k] ??= {}) as typeof at;
  const k = where[where.length - 1]!;
  if (value !== undefined) at[k] = value;
  else if (Array.isArray(at)) at.splice(k as number, 1);
  else delete at[k];
}
const plain = (v: unknown): Obj => JSON.parse(JSON.stringify(v)) as Obj;

/** Makes the steps in the text, and checks that they are all that changed. */
function apply(text: string, format: File['format'], steps: Step[], next?: string): string {
  const parse = (s: string) => plain(format === 'toml' ? parseToml(s) : JSON.parse(s));
  let out = next ?? text;
  try {
    const want = parse(text);
    for (const step of steps) {
      if (next === undefined) out = setJson(out, step.path, step.value);
      setIn(want, step);
    }
    if (isDeepStrictEqual(parse(out), want)) return out;
  } catch { /* refused below */ }
  throw new Refusal(UNSAFE);
}
const change = (file: File, home: string, steps: (root: Obj) => Step[]): Promise<void> => editDoc(file, home, (given) => {
  const bom = given?.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = given?.trim() ? given.slice(bom.length) : '{}\n';
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new Refusal('isn’t valid JSON. Fix it first, then try again'); }
  if (!isObj(root)) throw new Refusal('isn’t a list of settings');
  return bom + apply(text, 'json', steps(root));
});

/** The hook where it is now, in the text that is about to change. */
const again = (agent: SkillAgentId, file: File, root: Obj, id: string): RawHook => {
  const hook = hooksIn(agent, file, root).find((h) => h.id === id);
  if (!hook) throw new Refusal('changed just now. Look at the list again');
  return hook.raw;
};

/** Codex files an approval under a hook's place. `used`: something is on record for that place. */
type Used = (event: string, group: number, index?: number) => boolean;
const NEVER: Used = () => false;

/** Adds a group at the end, so no other hook moves, and past any place with an old record. */
function append(root: Obj, event: string, group: Obj, used: Used): Step[] {
  const there = obj(root.hooks)[event];
  if ((root.hooks !== undefined && !isObj(root.hooks)) || (there !== undefined && !Array.isArray(there))) throw new Refusal('has something else where its hooks should be. Change it in the file');
  const all: Obj[] = [];
  const from = there?.length ?? 0;
  while (used(event, from + all.length)) all.push({ hooks: [] });
  all.push(group);
  return there ? all.map((value, n) => ({ path: ['hooks', event, from + n], value })) : [{ path: ['hooks', event], value: all }];
}
/** Takes one out, with what is empty after it. An empty group stays where the ones after it, or a record, need the place. */
function takeOut(root: Obj, { event, group, index }: RawHook, used: Used): Step[] {
  const hooks = root.hooks as Record<string, Obj[]>;
  const groups = hooks[event]!;
  const beside = (groups[group]!.hooks as unknown[]).length > 1;
  if (beside) return [{ path: ['hooks', event, group, 'hooks', index], value: undefined }];
  if (groups.some((_, g) => g >= group && used(event, g))) return [{ path: ['hooks', event, group], value: { hooks: [] } }];
  if (groups.length > 1) return [{ path: ['hooks', event, group], value: undefined }];
  return [{ path: Object.keys(hooks).length > 1 ? ['hooks', event] : ['hooks'], value: undefined }];
}

const usedIn = async (file: File, config: Obj): Promise<Used> => {
  const state = obj(obj(config.hooks).state);
  const sources = await sourcesOf(file.path);
  return (event, group, index) => recorded(state, sources, event, group, index);
};
/** Whether hooks beside this one, in the same group, move up into places Codex has a record of. */
const movesOthers = (root: Obj, { event, group, index }: RawHook, used: Used): boolean => {
  const beside = obj((obj(root.hooks)[event] as unknown[] | undefined)?.[group]).hooks;
  return Array.isArray(beside) && index < beside.length - 1 && used(event, group, index);
};
const MOVED = 'The hooks after it in the same group moved up, so Codex may skip them until you approve them again. Type /hooks in Codex to check.';

// ---- What to say

const OFF: Partial<Record<SkillAgentId, string>> = {
  claude: 'All of Claude’s hooks are turned off in its settings (disableAllHooks), so it won’t run.',
  codex: 'Codex’s hooks are turned off in its config.toml, so it won’t run.',
};
const isOff = (agent: SkillAgentId, root: Obj, config: Obj): boolean => {
  const features = obj(config.features);
  return agent === 'claude' ? root.disableAllHooks === true : agent === 'codex' && (features.hooks ?? features.codex_hooks) === false;
};
const done = (agent: SkillAgentId, ...notes: (string | false | undefined)[]): ExtraResult => {
  const note = notes.filter(Boolean).join(' ');
  return { agent, ok: true, ...(note ? { note } : {}) };
};
async function attempt(agent: SkillAgentId, work: () => Promise<ExtraResult>): Promise<ExtraResult> {
  try { return await work(); } catch (err) {
    // Anything else could quote the file.
    return { agent, ok: false, error: err instanceof Refusal || err instanceof AppError ? err.message : `Strado couldn’t change ${LABELS[agent]}’s hooks.` };
  }
}
const checked = (command: string): string => {
  const text = command.trim();
  if (!text) throw new AppError('VALIDATION', 'Type the command to run.');
  if (text.includes('\0')) throw new AppError('VALIDATION', 'That command has a character in it that can’t be saved.');
  if (isStrados(text)) throw new AppError('VALIDATION', 'That is one of Strado’s own hooks. Strado sets those up by itself.');
  return text;
};

// ---- The three changes

const AT: Record<HookMoment, string> = {
  start: 'when a session starts', message: 'when you send a message', 'before-tool': 'before a tool runs', permission: 'when it asks for permission',
  'after-tool': 'after a tool runs', finish: 'when it finishes', end: 'when a session ends',
};
/** Both give a hook at the end about a second unless it says more; Codex allows no more than three. */
const END_SECONDS: Partial<Record<SkillAgentId, number>> = { claude: 10, codex: 3 };

export const addHook = (ctx: HookContext, body: NewHook): Promise<ExtraChange> => inTurn(async () => {
  const command = 'copy' in body ? (await find(ctx.home, body.copy)).hook.raw.command : checked(body.command);
  const { moment } = body;
  const tools = forMoment(moment, body.tools);
  const results: ExtraResult[] = [];
  for (const agent of new Set(body.agents)) {
    results.push(await attempt(agent, async () => {
      const name = LABELS[agent];
      if (!MOMENTS[moment].includes(agent)) throw new Refusal(`${name} can’t run a hook ${AT[moment]}.`);
      const { hooks, root, config, problem } = await read(ctx.home, agent);
      if (problem) throw new Refusal(problem);
      const off = isOff(agent, root, config) && OFF[agent];
      const same = twin(hooks, moment, tools, command);
      if (same) return done(agent, `${name} already has this hook.`, off, !off && agent === 'codex' && (await codexSays(same, config)));

      if (isPlugin(agent)) {
        const isNew = await installHookPlugin(ctx.home, agent, agent === 'opencode' && await ctx.opencode2());
        const value = { moment, ...(tools ? { tools } : {}), command };
        try {
          await change(pluginFile(ctx.home, agent), ctx.home, (now) => {
            if (now.hooks !== undefined && !Array.isArray(now.hooks)) throw new Refusal(UNSAFE);
            return [now.hooks ? { path: ['hooks', now.hooks.length], value } : { path: ['hooks'], value: [value] }];
          });
        } catch (err) {
          if (isNew) await removeHookPlugin(ctx.home, agent, false);
          throw err;
        }
        return done(agent, isNew && `If ${name} is open, close it and start it again for this to work.`);
      }
      const event = EVENT[moment];
      const matcher = matcherFor(agent, tools);
      const seconds = moment === 'end' ? END_SECONDS[agent] : undefined;
      const group = { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, ...(seconds ? { timeout: seconds } : {}) }] };
      const file = agent === 'claude' ? claudeFile(ctx.home) : codexFile(ctx.home);
      const used = agent === 'codex' ? await usedIn(file, config) : NEVER;
      await change(file, ctx.home, (now) => append(now, event, group, used));
      if (agent === 'claude') return done(agent, off);
      const two = readHooks(config.hooks).length > 0 && readHooks(root.hooks).length === 0;
      return done(agent, off || APPROVE, two && 'You also have hooks in config.toml, so Codex will say at the start that it reads both files. That does no harm.');
    }));
  }
  return { results };
});

/** Whether Codex runs a hook it already has. */
async function codexSays(hook: Own, config: Obj): Promise<string | undefined> {
  const { event, group, index } = hook.raw;
  const decided = record(obj(obj(config.hooks).state), await sourcesOf(hook.file.path), event, group, index) ?? {};
  if (decided.enabled === false) return 'It is turned off there. Type /hooks in Codex to turn it on.';
  return approved(hook.raw, decided) ? undefined : APPROVE;
}

export const editHook = (ctx: HookContext, id: string, body: HookEdit): Promise<ExtraChange> => inTurn(async () => {
  const command = checked(body.command);
  const { agent, hook } = await find(ctx.home, id);
  return { results: [await attempt(agent, async () => {
    if (maskSecrets(hook.raw.command) !== hook.raw.command) throw new Refusal('Part of this command is hidden, so it can’t be changed here. Remove it and add it again, or change it in the file.');
    const { hooks, root, config, problem } = await read(ctx.home, agent);
    if (problem) throw new Refusal(problem);
    const moment = momentOf(hook.raw.event);
    const asked = moment && body.tools ? forMoment(moment, body.tools) : undefined;
    // A matcher of the person's own stays until they pick something else.
    const tools = asked && asked !== hook.tools ? asked : undefined;
    if (tools && hook.raw.narrowed) throw new Refusal('This hook has an extra rule for when it runs. Change its tools in the file.');
    if (command === hook.raw.command && !tools) return done(agent);
    const which = tools ?? hook.tools;
    if (moment && !hook.raw.narrowed && (which || !hook.raw.on) && twin(hooks, moment, which, command, id)) return done(agent, `${LABELS[agent]} already has a hook like that, so nothing was changed.`);

    if (isPlugin(agent)) {
      await installHookPlugin(ctx.home, agent, agent === 'opencode' && await ctx.opencode2());
      await change(hook.file, ctx.home, (now) => {
        const { index } = again(agent, hook.file, now, id);
        return [{ path: ['hooks', index, 'command'], value: command }, ...(tools ? [{ path: ['hooks', index, 'tools'], value: tools }] : [])];
      });
      return done(agent);
    }
    const used = agent === 'codex' ? await usedIn(hook.file, config) : NEVER;
    const matcher = matcherFor(agent, tools);
    let moved = false;
    if (hook.file.format === 'toml') await editDoc(hook.file, ctx.home, (text) => {
      const now = parseToml(text ?? '');
      const { event, group, index } = again(agent, hook.file, now, id);
      const at = ['hooks', event, group];
      let next = setTomlCommand(text!, event, group, index, command);
      if (tools) {
        if ((obj((obj(now.hooks)[event] as unknown[])[group]).hooks as unknown[]).length > 1) throw new Refusal('This hook shares its tools with others in config.toml. Change them in the file.');
        next = setTomlMatcher(next, event, group, index, matcher);
      }
      return apply(text!, 'toml', [{ path: [...at, 'hooks', index, 'command'], value: command }, ...(tools ? [{ path: [...at, 'matcher'], value: matcher }] : [])], next);
    });
    else await change(hook.file, ctx.home, (now) => {
      const raw = again(agent, hook.file, now, id);
      const at = ['hooks', raw.event, raw.group];
      const group = (obj(now.hooks)[raw.event] as Obj[])[raw.group]!;
      if (tools && (group.hooks as unknown[]).length > 1) {
        // The others in its group keep their tools, so it gets a group of its own.
        moved = movesOthers(now, raw, used);
        const { matcher: _old, hooks: _all, ...rest } = group;
        return [...append(now, raw.event, { ...rest, ...(matcher ? { matcher } : {}), hooks: [{ ...raw.entry, command }] }, used), ...takeOut(now, raw, used)];
      }
      return [{ path: [...at, 'hooks', raw.index, 'command'], value: command }, ...(tools && (matcher || group.matcher !== undefined) ? [{ path: [...at, 'matcher'], value: matcher }] : [])];
    });
    return done(agent, isOff(agent, root, config) ? OFF[agent] : agent === 'codex' && APPROVE, moved && MOVED);
  })] };
});

export const removeHook = (ctx: HookContext, id: string): Promise<ExtraChange> => inTurn(async () => {
  const { agent, hook } = await find(ctx.home, id);
  return { results: [await attempt(agent, async () => {
    const { config, problem } = await read(ctx.home, agent);
    if (problem) throw new Refusal(problem);
    if (isPlugin(agent)) {
      let left = 0;
      await change(hook.file, ctx.home, (now) => {
        left = (now.hooks as unknown[]).length - 1;
        return [{ path: ['hooks', again(agent, hook.file, now, id).index], value: undefined }];
      });
      if (!left) await removeHookPlugin(ctx.home, agent);
      return done(agent);
    }
    const used = agent === 'codex' ? await usedIn(hook.file, config) : NEVER;
    let moved = false;
    if (hook.file.format === 'toml') await editDoc(hook.file, ctx.home, (text) => {
      const now = plain(parseToml(text ?? ''));
      const raw = again(agent, hook.file, now, id);
      moved = movesOthers(now, raw, used);
      const [step] = takeOut(now, raw, used) as [Step];
      const stays = step.value !== undefined;
      const beside = step.path.length === 5;
      // In a group that stays, only its hook goes: [[hooks.Stop]] alone keeps the place.
      const steps: Step[] = stays ? [{ path: ['hooks', raw.event, raw.group, 'hooks'], value: undefined }] : [step];
      return apply(text!, 'toml', steps, cutTomlHook(text!, raw.event, raw.group, raw.index, !stays && !beside));
    });
    else await change(hook.file, ctx.home, (now) => {
      const raw = again(agent, hook.file, now, id);
      moved = movesOthers(now, raw, used);
      return takeOut(now, raw, used);
    });
    return done(agent, moved && MOVED);
  })] };
});
