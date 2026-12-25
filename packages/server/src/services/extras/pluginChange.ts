// Installing, switching and removing a plugin, always for the person and never
// for a project. The agent's own program does it where it can:
// - Claude Code: `plugin install|enable|disable|uninstall --scope user --json`.
//   A plugin that installs by running a command is refused without a terminal,
//   and Strado never answers that for the person (`--yes`).
// - Codex: `plugin add|remove`; on and off is `enabled` in config.toml.
// - OpenCode: `plugin add|remove`. Its remove knows only plain entries under
//   `plugins`, so any other is taken out of the file. It has no on and off: an
//   entry "-id" needs the id the plugin's code declares.
// - Pi: `install|remove`. Off is what its docs give for "load none of that type":
//   an empty list for each kind. `pi config` writes "-path" for a single file.
import path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { AppError } from '../../errors.js';
import { editFileGuarded } from '../agentConfig/engine.js';
import { setJson } from '../mcpServers/jsonEdit.js';
import { setToml, TomlError } from '../mcpServers/toml.js';
import type { SkillAgentId } from '../skills/types.js';
import type { AgentPlugin, ExtraChange, ExtraResult, NewPlugin } from './types.js';
import { listExtras } from './index.js';
import { entrySpec, OPENCODE_FILES, pluginKey } from './opencode.js';
import { ALL_OFF, packagePlace } from './pi.js';
import { CODEX_LOCAL, forgetCatalog } from './pluginCatalog.js';
import { LABEL, LIMITS, PluginError, reason, runAgent, tidy } from './program.js';
import { paths } from './bundle.js';
import { isObj, list, obj, str } from './read.js';

type Ctx = { home: string };
type Note = string | undefined;

const MARKET = /^[A-Za-z0-9][\w.+-]*@[A-Za-z0-9][\w.-]*$/;
const NPM = /^(?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*(?:@[\w^~*][\w.^~*+-]*)?$/i;
const HOST = String.raw`[a-z0-9][a-z0-9.-]*(?::\d{1,5})?`;
const REPO = String.raw`(?:[\w.~][\w.~-]*\/)+[\w.~][\w.~-]*`;
const REF = String.raw`[\w.][\w./-]*`;
const OPENCODE_GIT = new RegExp(String.raw`^(?:(?:github|gitlab|bitbucket):[\w.][\w.-]*\/[\w.][\w.-]*|(?:git\+)?https:\/\/${HOST}\/${REPO}|git\+ssh:\/\/(?:git@)?${HOST}[/:]${REPO}|git@${HOST}:${REPO})(?:#${REF})?$`, 'i');
const PI_GIT = new RegExp(String.raw`^(?:git:(?:git@${HOST}:|(?:https:\/\/|ssh:\/\/(?:git@)?)?${HOST}\/)|https:\/\/${HOST}\/|ssh:\/\/(?:git@)?${HOST}\/)${REPO}(?:@${REF})?$`, 'i');

/** What to hand the agent's program, or a refusal. Nothing here can be read as an option, a path or a command. */
export function checkRef(agent: SkillAgentId, typed: string): string {
  const ref = typed.trim();
  const bad = (what: string): never => { throw new AppError('VALIDATION', what); };
  if (!ref || ref.length > 500 || /[\s\x00-\x1f\x7f]/.test(ref)) return bad("That isn't a plugin's name or address.");
  if (/\/\/[^/@]*:[^/@]*@/.test(ref)) return bad('Leave the password out of the address. git on this machine signs in by itself.');
  if (/(?:^|[/:])\.\.?(?:[/#@]|$)/.test(ref)) return bad("That isn't a plugin's name or address.");
  if (agent === 'claude' || agent === 'codex') return MARKET.test(ref) ? ref : bad('Pick a plugin from the list.');
  if (agent === 'opencode') return NPM.test(ref) || OPENCODE_GIT.test(ref) ? ref : bad('OpenCode takes an npm package, like package-name, or a git address, like github:owner/repo.');
  if (ref.startsWith('npm:') && NPM.test(ref.slice(4))) return ref;
  if (PI_GIT.test(ref)) return ref;
  // Pi would read a bare name as a folder.
  return NPM.test(ref) ? `npm:${ref}` : bad('Pi takes an npm package, like npm:package-name, or a git address, like git:github.com/owner/repo.');
}

const turns = new Map<string, Promise<unknown>>();
/** One change at a time for each agent: they all rewrite the same few files. */
async function change({ home }: Ctx, agent: SkillAgentId, work: () => Promise<Note>): Promise<ExtraChange> {
  const key = `${agent}:${home}`;
  const mine = (turns.get(key) ?? Promise.resolve()).then(async (): Promise<ExtraResult> => {
    try {
      const note = await work();
      return { agent, ok: true, ...(note ? { note } : {}) };
    } catch (err) {
      return { agent, ok: false, error: explain(err, agent) };
    } finally { forgetCatalog(home, agent); }
  });
  turns.set(key, mine);
  const result = await mine;
  if (turns.get(key) === mine) turns.delete(key);
  return { results: [result] };
}
function explain(err: unknown, agent: SkillAgentId): string {
  if (err instanceof PluginError) return err.message;
  if (err instanceof TomlError) return `Strado can't change Codex's config.toml safely (${err.message}).`;
  if (err instanceof AppError && err.code !== 'SHELL_FAILED') return err.message;
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'EACCES' || code === 'EPERM' ? `Strado isn't allowed to change ${LABEL[agent]}'s settings file.` : `${LABEL[agent]}'s settings couldn't be changed.`;
}

async function run(ctx: Ctx, agent: SkillAgentId, args: string[]): Promise<string> {
  const ran = await runAgent(agent, ctx.home, args, LIMITS.change);
  if (ran.code !== 0) throw new PluginError(reason(agent, ran, ctx.home));
  return ran.out;
}

async function claude({ home }: Ctx, verb: 'install' | 'enable' | 'disable' | 'uninstall', ref: string): Promise<Note> {
  const ran = await runAgent('claude', home, ['plugin', verb, '--json', '--scope', 'user', '--', ref], LIMITS.change);
  // Other lines can come before the answer.
  const said = ran.out.split('\n').reverse().map((l) => { try { return obj(JSON.parse(l)); } catch { return {}; } }).find((o) => 'outcome' in o);
  if (!said) { if (ran.code === 0) return undefined; throw new PluginError(reason('claude', ran, home)); }
  const message = str(said.message) ?? '';
  if (said.outcome !== 'ok') {
    if (said.alreadyInGoalState === true || (verb === 'uninstall' && said.failureCode === 'not_installed')) return undefined;
    if (said.shownCommand !== undefined) throw new PluginError(`Installing this one runs a command on your machine${str(obj(said.shownCommand).command) ? ` (${tidy(str(obj(said.shownCommand).command)!, home)})` : ''}, and Claude Code wants you to approve it yourself. In a terminal, run: claude plugin install ${ref}`);
    const first = paths(said.disableFirst);
    if (first.length) throw new PluginError(`${first.join(', ')} still ${first.length === 1 ? 'needs' : 'need'} this one. Turn that off first.`);
    throw new PluginError(tidy(message, home) || reason('claude', ran, home));
  }
  const also = /\(\+ \d+ dependenc(?:y|ies): ([^)]+)\)/.exec(message)?.[1];
  const needed = /warning: required by (.+)$/m.exec(message)?.[1];
  const unset = typeof said.unsetOptionCount === 'number' ? said.unsetOptionCount : 0;
  return [
    also && `It also installed what it needs: ${tidy(also, home)}.`,
    unset > 0 && `It has ${unset === 1 ? 'a setting' : `${unset} settings`} for you to fill in: type /plugin configure ${ref} in Claude Code.`,
    needed && `Still installed and needing it: ${tidy(needed, home)}.`,
  ].filter(Boolean).join(' ') || undefined;
}

export async function addPlugin(ctx: Ctx, { agent, ref: typed }: NewPlugin): Promise<ExtraChange> {
  const ref = checkRef(agent, typed);
  return change(ctx, agent, async () => {
    if (agent === 'claude') return claude(ctx, 'install', ref);
    if (agent === 'opencode') { await run(ctx, agent, ['plugin', 'add', '--', ref]); return undefined; }
    // Pi knows no `--`; a ref never starts with "-".
    if (agent === 'pi') { await run(ctx, agent, ['install', ref]); return undefined; }
    const out = await codex(ctx, 'add', ref);
    try { if (obj(JSON.parse(out)).authPolicy === 'ON_INSTALL') return 'If it works with an online service, Codex asks you to sign in to that itself.'; } catch { /* an older Codex's plain words */ }
    return undefined;
  });
}
async function codex(ctx: Ctx, verb: 'add' | 'remove', ref: string): Promise<string> {
  const args = (more: string[]) => ['plugin', verb, '--json', ...more, '--', ref];
  const ran = await runAgent('codex', ctx.home, args(CODEX_LOCAL), LIMITS.change);
  if (ran.code === 0) return ran.out;
  if (/unknown feature/i.test(ran.err)) return run(ctx, 'codex', args([]));
  throw new PluginError(reason('codex', ran, ctx.home));
}

async function find({ home }: Ctx, id: string, may: 'canToggle' | 'canRemove'): Promise<AgentPlugin> {
  const p = (await listExtras({ home })).plugins.find((x) => x.id === id);
  if (!p) throw new AppError('NOT_FOUND', "That plugin isn't installed any more.");
  if (!p[may]) throw new AppError('VALIDATION', may === 'canToggle' ? `${p.name} can't be turned on or off here.` : `${p.name} can't be removed here.`);
  return p;
}

export async function switchPlugin(ctx: Ctx, id: string, on: boolean): Promise<ExtraChange> {
  const { agent } = await find(ctx, id, 'canToggle');
  const key = id.slice(agent.length + 1);
  return change(ctx, agent, async () => {
    if (agent === 'claude') return claude(ctx, on ? 'enable' : 'disable', checkRef(agent, key));
    if (agent === 'codex') await editFileGuarded(path.join(ctx.home, '.codex', 'config.toml'), (text) => (text === null ? null : setToml(text, ['plugins', key, 'enabled'], on)));
    if (agent === 'pi') await switchPi(ctx.home, key, on);
    return undefined;
  });
}

async function switchPi(home: string, key: string, on: boolean): Promise<void> {
  const base = path.join(home, '.pi', 'agent');
  await editFileGuarded(path.join(base, 'settings.json'), (text) => {
    const doc = text?.trim() ? text : '{}';
    const settings = json(doc);
    const at = list(settings.packages).findIndex((p) => packagePlace(p, base, home)?.key === key);
    if (at >= 0) {
      const { source } = packagePlace((settings.packages as unknown[])[at], base, home)!;
      return setJson(doc, ['packages', at], on ? source : { source, ...ALL_OFF });
    }
    if (!key.startsWith(path.join(base, 'extensions') + path.sep)) return null;
    const rel = path.relative(base, key).split(path.sep).join('/');
    const rules = paths(settings.extensions).filter((r) => !(/^[+-]/.test(r) && path.resolve(base, r.slice(1).replace(/^~(?=$|\/)/, home)) === key));
    // "+" also wins over a "!pattern" that covers it.
    const next = on ? (rules.some((r) => r.startsWith('!')) ? [...rules, `+${rel}`] : rules) : [...rules, `-${rel}`];
    return setJson(doc, ['extensions'], next);
  });
}
function json(text: string): Record<string, unknown> {
  const errors: never[] = [];
  const value: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length || !isObj(value)) throw new PluginError("Its settings file isn't valid JSON, so Strado left it alone.");
  return value;
}

export async function removePlugin(ctx: Ctx, id: string): Promise<ExtraChange> {
  const { agent } = await find(ctx, id, 'canRemove');
  const key = id.slice(agent.length + 1);
  return change(ctx, agent, async () => {
    if (agent === 'claude') return claude(ctx, 'uninstall', checkRef(agent, key));
    if (agent === 'codex') await codex(ctx, 'remove', checkRef(agent, key));
    if (agent === 'opencode') await removeOpencode(ctx, key);
    if (agent === 'pi') await removePi(ctx, key);
    return undefined;
  });
}

async function removePi(ctx: Ctx, key: string): Promise<void> {
  const base = path.join(ctx.home, '.pi', 'agent');
  let place: ReturnType<typeof packagePlace>;
  await editFileGuarded(path.join(base, 'settings.json'), (text) => {
    place = !text?.trim() ? undefined : list(json(text).packages).map((p) => packagePlace(p, base, ctx.home)).find((p) => p?.key === key);
    return null;
  });
  if (!place) return;
  // A folder is kept relative to the settings file, and Pi reads it relative to where it runs.
  const source = place.from === 'local folder' ? place.at : place.source;
  if (source.startsWith('-')) throw new PluginError("Its address in Pi's settings.json can't be used.");
  await run(ctx, 'pi', ['remove', source]);
}

async function removeOpencode(ctx: Ctx, key: string): Promise<void> {
  const root = path.join(ctx.home, '.config', 'opencode');
  const each = async (edit: (text: string, config: Record<string, unknown>) => string | null) => {
    for (const file of OPENCODE_FILES) await editFileGuarded(path.join(root, file), (text) => (text?.trim() ? edit(text, json(text)) : null));
  };
  const plain = new Set<string>();
  await each((_, config) => { for (const e of list(config.plugins)) if (typeof e === 'string' && pluginKey(e, root) === key) plain.add(e); return null; });
  for (const spec of plain) {
    const ran = await runAgent('opencode', ctx.home, ['plugin', 'remove', '--', spec], LIMITS.change);
    if (ran.code !== 0 && !/is not configured/.test(ran.out + ran.err)) throw new PluginError(reason('opencode', ran, ctx.home));
  }
  await each((text, config) => {
    let next = text;
    for (const name of ['plugin', 'plugins']) {
      const all = config[name];
      if (typeof all === 'string') { if (pluginKey(all, root) === key) next = setJson(next, [name], undefined); continue; }
      if (!Array.isArray(all)) continue;
      // From the end, so the places before stay right.
      for (let i = all.length - 1; i >= 0; i--) { const spec = entrySpec(all[i]); if (spec && pluginKey(spec, root) === key) next = setJson(next, [name, i], undefined); }
    }
    return next;
  });
}
