// Finding skill folders on disk.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { MAX_DEPTH, type Root } from './facts.js';
import { frontIsComplete, parseFront, type Front } from './frontmatter.js';

/** Runs at most `max` of the tasks it is given at once, so hundreds of skills don't open hundreds of files. */
export function gate(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let free = max;
  const queue: (() => void)[] = [];
  return async (task) => {
    if (free > 0) free--; else await new Promise<void>((go) => queue.push(go));
    try { return await task(); } finally { const next = queue.shift(); if (next) next(); else free++; }
  };
}
export type Gate = ReturnType<typeof gate>;

export function inside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** One way to reach a skill: a folder, or a link to one, in a folder agents scan. */
export type Finding = {
  root: Root;
  /** The path as found, links and all. */
  at: string;
  real: string;
  /** 1: directly in the root. */
  depth: number;
  /** `at` itself is a link, directly in the root: taking it away touches no files. */
  link: boolean;
  /** The folder has files but no SKILL.md, there or below. */
  empty?: boolean;
};
export type Scan = { root: Root; real: string; findings: Finding[]; pluginDirs: string[] };

export async function scanRoot(root: Root, io: Gate): Promise<Scan | null> {
  const real = await fsp.realpath(root.dir).catch(() => null);
  if (!real) return null;
  const out: Scan = { root, real, findings: [], pluginDirs: [] };
  // Two links to one group, or a link back up, are walked once.
  const walked = new Set([real]);

  // Answers whether there is a skill at or below `at`.
  const visit = async (at: string, depth: number, isLink: boolean): Promise<boolean> => {
    const [entries, realAt] = await io(() => Promise.all([
      fsp.readdir(at, { withFileTypes: true }).catch(() => null), fsp.realpath(at).catch(() => null),
    ]));
    if (!entries || !realAt) return false;
    const finding = { root, at, real: realAt, depth, link: isLink && depth === 1 };
    const isPlugin = depth === 1 && entries.some((e) => e.name === '.claude-plugin');
    if (isPlugin) out.pluginDirs.push(at);
    if (entries.some((e) => e.name === 'SKILL.md')) { out.findings.push(finding); return true; }
    if (walked.has(realAt)) return true;
    walked.add(realAt);
    let any = isPlugin;
    if (depth < MAX_DEPTH) any = (await children(at, entries, depth + 1)) || any;
    if (!any && depth === 1 && entries.some((e) => !e.name.startsWith('.'))) out.findings.push({ ...finding, empty: true });
    return any;
  };
  const children = async (dir: string, entries: import('node:fs').Dirent[], depth: number): Promise<boolean> => {
    const dirs = entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.') && e.name !== 'node_modules');
    return (await Promise.all(dirs.map((e) => visit(path.join(dir, e.name), depth, e.isSymbolicLink())))).some(Boolean);
  };
  const top = await fsp.readdir(real, { withFileTypes: true }).catch(() => []);
  await children(root.dir, top, 1);
  return out;
}

export type SkillFile = Front & {
  /** SKILL.md leads out of the skill's folder. Never opened: in a cloned project it could point anywhere. */
  outside?: boolean;
  missing?: boolean;
  unreadable?: boolean;
};

const HEAD = 8 * 1024;
const MAX_TEXT = 1024 * 1024;

export async function readSkillFile(dir: string): Promise<SkillFile> {
  const file = path.join(dir, 'SKILL.md');
  const stat = await fsp.lstat(file).catch(() => null);
  if (!stat) return { kind: 'none', missing: true, problem: 'There is no SKILL.md in this folder, so no agent can load it.' };
  if (stat.isSymbolicLink()) {
    const real = await fsp.realpath(file).catch(() => null);
    if (!real || !inside(dir, real)) {
      return { kind: 'ok', outside: true, problem: 'SKILL.md is a link that leads out of the skill\'s folder, so Strado doesn\'t open it.' };
    }
  } else if (!stat.isFile()) {
    return { kind: 'none', missing: true, problem: 'SKILL.md is not a file, so no agent can load it.' };
  }
  const handle = await fsp.open(file, 'r').catch(() => null);
  if (!handle) return { kind: 'none', unreadable: true, problem: 'SKILL.md can\'t be opened. Check its permissions.' };
  try {
    const buf = Buffer.alloc(HEAD);
    const { bytesRead } = await handle.read(buf, 0, HEAD, 0);
    let text = buf.toString('utf8', 0, bytesRead);
    if (bytesRead === HEAD && !frontIsComplete(text)) {
      const all = Buffer.alloc(Math.min((await handle.stat()).size, MAX_TEXT));
      text = all.toString('utf8', 0, (await handle.read(all, 0, all.length, 0)).bytesRead);
    }
    return parseFront(text);
  } catch {
    return { kind: 'none', unreadable: true, problem: 'SKILL.md can\'t be read.' };
  } finally {
    await handle.close();
  }
}
