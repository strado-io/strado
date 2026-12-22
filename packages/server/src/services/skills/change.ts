// Settings → Skills, the changing half. A skill has one real folder; every
// other agent gets a link to it, so there is one text to keep right. Nothing
// here takes a path from the client: ids are looked up in a fresh listing.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../../errors.js';
import { editFileGuarded, resolveWriteTarget } from '../agentConfig/engine.js';
import type { NewSkill, Skill, SkillAgentId, SkillDetail } from './types.js';
import { AGENTS, labelOf, rootsFor, type Root } from './facts.js';
import { newSkillText, parseFront } from './frontmatter.js';
import { linkName, listSkills, type Entry, type Where } from './list.js';
import { inside } from './scan.js';

export const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_FILES = 500;
const MAX_TEXT = 1024 * 1024;
const revOf = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
const exists = (p: string) => fsp.lstat(p).then(() => true, () => false);

// One change at a time: each looks at the folders first and acts on what it saw.
let last: Promise<unknown> = Promise.resolve();
function alone<T>(task: () => Promise<T>): Promise<T> {
  const next = last.then(() => task().catch((err: unknown) => { throw plain(err); }));
  last = next.catch(() => undefined);
  return next;
}

/** File errors in words a person can act on. */
function plain(err: unknown): unknown {
  const { code } = (err ?? {}) as NodeJS.ErrnoException;
  if (err instanceof AppError || !code) return err;
  if (code === 'EACCES' || code === 'EPERM') return new AppError('VALIDATION', 'Strado isn\'t allowed to change the skill folder. Check its permissions and try again.');
  if (code === 'EROFS') return new AppError('VALIDATION', 'The skill folder is on a disk that can\'t be written to.');
  if (code === 'ENOSPC') return new AppError('VALIDATION', 'The disk is full. Free some space and try again.');
  if (code === 'EEXIST' || code === 'ENOTDIR') return new AppError('VALIDATION', 'Something else is already in that place. Reload the page and try again.');
  return err;
}

function assertSize(text: string): void {
  if (text.length > MAX_TEXT) throw new AppError('VALIDATION', 'This is too long for a skill. Keep it under 1 MB, and put long material in files next to SKILL.md.');
}

async function find(where: Where, id: string): Promise<Entry> {
  const entry = (await listSkills(where)).entries.find((e) => e.skill.id === id);
  if (!entry) throw new AppError('NOT_FOUND', 'This skill is no longer there. It may have been moved or removed.');
  return entry;
}

function assertEditable({ skill }: Entry): void {
  if (!skill.editable) throw new AppError('VALIDATION', skill.locked ?? 'This skill can\'t be changed here.');
}

/** The files of a skill, by path within it. Links are left out: they could lead anywhere. */
async function filesOf(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string, depth: number): Promise<void> => {
    const entries = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth < 8) await walk(at, depth + 1); } else if (e.isFile() || at === 'SKILL.md') out.push(at);
    }
  };
  await walk('', 1);
  return out.sort((a, b) => Number(b === 'SKILL.md') - Number(a === 'SKILL.md'));
}

async function detail({ skill, file }: Entry): Promise<SkillDetail> {
  if (file.outside) throw new AppError('VALIDATION', file.problem!);
  const text = file.missing ? '' : await fsp.readFile(path.join(skill.dir, 'SKILL.md'), 'utf8').catch(() => {
    throw new AppError('VALIDATION', 'SKILL.md can\'t be opened. Check its permissions.');
  });
  return { skill, text, rev: revOf(text), files: await filesOf(skill.dir) };
}

export async function readSkill(where: Where, id: string): Promise<SkillDetail> {
  return detail(await find(where, id));
}

export function saveSkill(where: Where, id: string, input: string, rev: string): Promise<SkillDetail> {
  return alone(async () => {
    assertSize(input);
    // Codex doesn't load a file with a byte order mark, and nobody can see one to delete it.
    const text = input.replace(/^\uFEFF/, '');
    const entry = await find(where, id);
    assertEditable(entry);
    const front = parseFront(text);
    if (front.problem) throw new AppError('VALIDATION', front.problem);
    // SKILL.md may be a link within the skill's folder; one that leads out is locked above.
    const file = await resolveWriteTarget(path.join(entry.skill.dir, 'SKILL.md'));
    await editFileGuarded(file, (now) => {
      // The only CONFLICT here: the page reads that code as "the file changed".
      if (revOf(now ?? '') !== rev) throw new AppError('CONFLICT', 'SKILL.md changed since you opened it. Reload it, then make your change again.');
      return text;
    }, entry.skill.source === 'project' ? where.worktree : undefined);
    return detail(await find(where, id));
  });
}

/** The folder an agent's skills go in, made if needed. A project's must not lead out of the project. */
async function openRoot(root: Root, where: Where): Promise<string> {
  if (root.scope === 'project') {
    let there = root.dir;
    while (!(await exists(there))) there = path.dirname(there);
    const [real, project] = await Promise.all([fsp.realpath(there).catch(() => null), fsp.realpath(where.worktree!)]);
    if (!real || !(real === project || inside(project, real))) {
      throw new AppError('VALIDATION', `This project's ${root.shown} folder is a link that leads out of the project, so Strado doesn't write there.`);
    }
  }
  await fsp.mkdir(root.dir, { recursive: true });
  return fsp.realpath(root.dir);
}

/** Links `at` to the skill's folder. A project's links are relative, so they still work in another clone. */
async function link(root: Root, name: string, real: string, where: Where): Promise<string> {
  const dir = await openRoot(root, where);
  const at = path.join(dir, name);
  await fsp.symlink(root.scope === 'project' ? path.relative(dir, real) : real, at, 'dir');
  return at;
}

const rootOf = (where: Where, scope: Root['scope'], agent: SkillAgentId): Root =>
  rootsFor(where.home, where.worktree).find((r) => r.scope === scope && r.links && r.owner === agent)!;

export function createSkill(home: string, input: NewSkill): Promise<Skill> {
  return alone(async () => {
    const where: Where = { home, worktree: input.worktree };
    const { name } = input;
    if (name.length > 64 || !NAME.test(name)) {
      throw new AppError('VALIDATION', 'Use up to 64 lowercase letters and digits for the name, with single hyphens between words.');
    }
    if (name === 'synced' || name === 'anthropic-skills') throw new AppError('VALIDATION', `Claude Code keeps the name ${name} for itself. Choose another.`);
    if (!input.description.trim()) throw new AppError('VALIDATION', 'Write a description. Agents use it to decide when to load the skill.');
    if (input.description.trim().length > 1024) throw new AppError('VALIDATION', 'The description can be up to 1024 characters. Shorten it.');
    assertSize(input.instructions);
    const chosen = AGENTS.map((a) => a.id).filter((id) => input.agents.includes(id));
    if (!chosen.length) throw new AppError('VALIDATION', 'Choose at least one agent.');

    const scope = input.worktree ? 'project' : 'personal';
    const { entries } = await listSkills(where);
    const same = entries.find(({ skill, findings }) => (skill.source === 'personal' || skill.source === 'project')
      && (skill.name === name || findings.some((f) => path.basename(f.at) === name)));
    if (same) throw new AppError('CONFLICT', `There is already a skill called ${name}, in ${same.skill.dir}. Choose another name.`);

    // The shared folder when it gives exactly the chosen agents. Otherwise the first
    // agent's own folder holds the skill and the others get links. OpenCode also reads
    // Claude's folder, so with Claude it needs no link, and can't be left out: the
    // answer shows it as on.
    const all = rootsFor(home, input.worktree).filter((r) => r.scope === scope && !r.builtin);
    const shared = all.find((r) => !r.owner)!;
    const roots = chosen.length === shared.readers.length && chosen.every((a) => shared.readers.includes(a)) ? [shared]
      : chosen.filter((a) => a !== 'opencode' || !chosen.includes('claude')).map((a) => rootOf(where, scope, a));

    const taken = await Promise.all(roots.map((r) => exists(path.join(r.dir, name))));
    if (taken.includes(true)) {
      throw new AppError('CONFLICT', `There is already something called ${name} in ${roots[taken.indexOf(true)]!.shown}. Choose another name.`);
    }

    const holder = await openRoot(roots[0]!, where);
    const real = path.join(holder, name);
    const undo: (() => Promise<unknown>)[] = [];
    try {
      await fsp.mkdir(real);
      undo.push(() => fsp.rm(real, { recursive: true, force: true }));
      await fsp.writeFile(path.join(real, 'SKILL.md'), newSkillText(name, input.description, input.instructions), { flag: 'wx' });
      for (const r of roots.slice(1)) {
        // Two agents' folders can be one and the same, through a link of the person's own.
        if (await exists(path.join(r.dir, name))) continue;
        const at = await link(r, name, real, where);
        undo.push(() => fsp.unlink(at));
      }
    } catch (err) {
      for (const step of undo.reverse()) await step().catch(() => undefined);
      throw err;
    }
    const made = (await listSkills(where)).entries.find((e) => e.skill.dir === real);
    if (!made) throw new AppError('NOT_FOUND', `The skill was written to ${real}, but it can't be found there now.`);
    return made.skill;
  });
}

export function useSkill(where: Where, id: string, agent: SkillAgentId, on: boolean): Promise<Skill> {
  return alone(async () => {
    const { skill, findings } = await find(where, id);
    const now = skill.agents.find((a) => a.id === agent)!;
    if (now.on === on) return skill;
    if (now.fixed) throw new AppError('VALIDATION', now.fixed);
    if (on) {
      const root = rootOf(where, skill.source === 'project' ? 'project' : 'personal', agent);
      const name = linkName(findings);
      if (await exists(path.join(root.dir, name))) {
        throw new AppError('VALIDATION', `There is already something called ${name} in ${root.shown}. Move it away first.`);
      }
      await link(root, name, skill.dir, where);
    } else {
      // Not `fixed`, so everything that leads this agent here is a link in its own folder.
      for (const f of findings.filter((x) => x.root.owner === agent)) await unlinkOnly(f.at, skill.dir);
      // Another agent's link may have gone through the one just taken away.
      for (const f of findings.filter((x) => x.link && x.root.owner !== agent)) {
        if (await exists(f.at) && !(await fsp.realpath(f.at).catch(() => null))) {
          await fsp.unlink(f.at);
          await fsp.symlink(skill.dir, f.at, 'dir');
        }
      }
    }
    return (await find(where, id)).skill;
  });
}

/** Takes a link away, after checking that it still is one, and to this skill. */
async function unlinkOnly(at: string, real: string): Promise<void> {
  const stat = await fsp.lstat(at).catch(() => null);
  if (!stat) return;
  if (!stat.isSymbolicLink() || (await fsp.realpath(at).catch(() => real)) !== real) {
    throw new AppError('VALIDATION', 'The skill folder changed in the meantime. Reload the page and try again.');
  }
  await fsp.unlink(at);
}

/** Moves the skill to `backups`, a folder of Strado's own. A dot folder next to the skills
 * would also be skipped by all four agents, but would show up in a project's git status. */
export function removeSkill(where: Where, id: string, backups: string): Promise<string> {
  return alone(async () => {
    const entry = await find(where, id);
    assertEditable(entry);
    const { dir } = entry.skill;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(backups, `${path.basename(dir)}.${stamp}-${crypto.randomBytes(3).toString('hex')}`);
    await fsp.mkdir(backups, { recursive: true });
    try {
      await fsp.rename(dir, backup);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
      // Another disk: the original only goes once the copy is complete.
      await fsp.cp(dir, backup, { recursive: true, verbatimSymlinks: true, errorOnExist: true });
      await fsp.rm(dir, { recursive: true });
    }
    for (const f of entry.findings) {
      const [root, parent] = await Promise.all([f.root.dir, path.dirname(f.at)].map((p) => fsp.realpath(p).catch(() => null)));
      // A link further down counts too, unless a linked group led out of the skill folders.
      if (root && parent && (parent === root || inside(root, parent))) await unlinkOnly(f.at, dir);
    }
    return backup;
  });
}
