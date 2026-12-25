// What each agent's own settings say about skills: switched off ones, and
// plugins. Only read here, never written.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { mainCheckout } from '../extras/read.js';
import { parseToml } from '../mcpServers/toml.js';

export type Json = Record<string, unknown>;
export const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** A missing or damaged file says nothing. */
export async function readJson(file: string): Promise<Json> {
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  const value: unknown = text ? parseJsonc(text, [], { allowTrailingComma: true }) : undefined;
  return isObj(value) ? value : {};
}

/** `*` and `?` as the agents use them: `*` stops at a slash only when `paths`. */
export function wildcard(pattern: string, paths = false): RegExp {
  const body = pattern.split(/(\*\*\/|\*\*|\*|\?)/).map((p) =>
    p === '**/' ? '(?:.*/)?' : p === '**' ? '.*' : p === '*' ? (paths ? '[^/]*' : '.*') : p === '?' ? (paths ? '[^/]' : '.')
      : p.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('');
  return new RegExp(`^${body}$`, 's');
}

export type ClaudeSettings = {
  overrides: Json;
  enabled: Json;
  /** Folder name of the signed-in account under skills/synced. */
  bucket?: string;
  sync: boolean;
  /** The person said yes to "do you trust this folder". */
  trusted: boolean;
};

export async function claudeSettings(home: string, worktree?: string): Promise<ClaudeSettings> {
  // A linked worktree also gets its main checkout's settings.local.json.
  const files = [path.join(home, '.claude/settings.json'),
    ...(worktree ? [path.join(worktree, '.claude/settings.json'), path.join(await mainCheckout(worktree), '.claude/settings.local.json'), path.join(worktree, '.claude/settings.local.json')] : [])];
  const [state, ...settings] = await Promise.all([path.join(home, '.claude.json'), ...files].map(readJson));
  const merged = (key: string): Json => Object.assign({}, ...settings.map((s) => (isObj(s[key]) ? s[key] : {})));
  const account = isObj(state!.oauthAccount) ? state!.oauthAccount : {};
  const projects = isObj(state!.projects) ? state!.projects : {};
  let trusted = false;
  for (let at = worktree; at && !trusted; at = path.dirname(at) === at ? undefined : path.dirname(at)) {
    const p = projects[at];
    trusted = isObj(p) && p.hasTrustDialogAccepted === true;
  }
  return {
    overrides: merged('skillOverrides'), enabled: merged('enabledPlugins'),
    bucket: account.organizationUuid && account.accountUuid ? `${String(account.organizationUuid)}_${String(account.accountUuid)}` : undefined,
    sync: settings[0]!.syncClaudeAiSkills !== false, trusted,
  };
}

export type CodexSettings = {
  /** "name@marketplace" → enabled. */
  plugins: Map<string, boolean>;
  rules: { path?: string; name?: string; enabled: boolean }[];
};

export function parseCodexConfig(text: string): CodexSettings {
  let config: Json = {};
  try { config = parseToml(text).value; } catch { /* a damaged file says nothing: Codex can't read it either */ }
  const rules = isObj(config.skills) && Array.isArray(config.skills.config) ? config.skills.config.filter(isObj) : [];
  return {
    // On unless `enabled = false`, as Codex has it.
    plugins: new Map(Object.entries(isObj(config.plugins) ? config.plugins : {}).flatMap(([id, p]) => (isObj(p) ? [[id, p.enabled !== false]] : []))),
    rules: rules.map((r) => ({ path: strings(r.path)[0], name: strings(r.name)[0], enabled: r.enabled !== false })),
  };
}

export async function codexSettings(home: string): Promise<CodexSettings> {
  const out = parseCodexConfig(await fsp.readFile(path.join(home, '.codex/config.toml'), 'utf8').catch(() => ''));
  // Codex compares real paths, so a rule written with a link's path counts too.
  await Promise.all(out.rules.map(async (r) => {
    if (r.path) r.path = await fsp.realpath(r.path.replace(/^~(?=\/)/, home)).catch(() => r.path);
  }));
  return out;
}

/** Whether OpenCode's permissions hide a skill. The last rule that matches decides. */
export async function opencodeDenies(home: string, worktree?: string): Promise<(id: string) => boolean> {
  const dirs = [path.join(home, '.config/opencode'), ...(worktree ? [worktree, path.join(worktree, '.opencode')] : [])];
  const files = await Promise.all(dirs.flatMap((d) => ['opencode.json', 'opencode.jsonc'].map((f) => readJson(path.join(d, f)))));
  const rules: { match: RegExp; deny: boolean }[] = [];
  for (const f of files) {
    // The older form, { permission: { skill: "deny" | { "name-*": "deny" } } }.
    const old = isObj(f.permission) ? f.permission.skill : undefined;
    for (const [k, v] of typeof old === 'string' ? [['*', old]] : isObj(old) ? Object.entries(old) : []) {
      rules.push({ match: wildcard(String(k)), deny: v === 'deny' });
    }
    for (const r of Array.isArray(f.permissions) ? f.permissions : []) {
      if (isObj(r) && typeof r.action === 'string' && typeof r.resource === 'string' && wildcard(r.action).test('skill')) {
        rules.push({ match: wildcard(r.resource), deny: r.effect === 'deny' });
      }
    }
  }
  return (id) => rules.filter((r) => r.match.test(id)).at(-1)?.deny ?? false;
}

/** Pi's "!pattern", "+path" and "-path" entries, for one of its skill folders. */
export async function piExcludes(home: string, worktree?: string): Promise<(at: string, rootDir: string, project: boolean) => boolean> {
  const [user, project] = await Promise.all([
    readJson(path.join(home, '.pi/agent/settings.json')), worktree ? readJson(path.join(worktree, '.pi/settings.json')) : {} as Json,
  ]);
  return (at, rootDir, isProject) => {
    const entries = strings((isProject ? project : user).skills);
    // Paths are written from the folder that holds `skills`.
    const rel = path.relative(path.dirname(rootDir), at);
    const spelled = [rel, at, `${rel}/SKILL.md`, `${at}/SKILL.md`];
    const exact = (e: string) => spelled.includes(e.slice(1).replace(/^\.\//, '').replace(/^~(?=\/)/, home));
    let off = entries.some((e) => e[0] === '!' && [...spelled, path.basename(at)].some((s) => wildcard(e.slice(1), true).test(s)));
    if (entries.some((e) => e[0] === '+' && exact(e))) off = false;
    if (entries.some((e) => e[0] === '-' && exact(e))) off = true;
    return off;
  };
}
