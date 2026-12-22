// What a plugin's folder brings, by count.
import path from 'node:path';
import { isObj, list, obj, type Obj, type Reader } from './read.js';

const MAX_FOUND = 2000;

/** Folders with a SKILL.md, down to `depth` levels under `dir`; a skill's own folders are its files. */
async function skillsIn(r: Reader, dir: string, depth: number, found: Set<string>): Promise<void> {
  if (found.size >= MAX_FOUND) return;
  if (await r.isFile(path.join(dir, 'SKILL.md'))) { found.add(path.resolve(dir)); return; }
  if (depth <= 0) return;
  for (const e of await r.dir(dir)) if (e.dir && e.name !== 'node_modules') await skillsIn(r, e.path, depth - 1, found);
}
export async function countSkills(r: Reader, root: string, dirs: string[], depth: number): Promise<number> {
  const found = new Set<string>();
  for (const d of dirs) { const dir = await r.inside(root, d); if (dir) await skillsIn(r, dir, depth, found); }
  return found.size;
}

/** Markdown files at `paths` (files, or folders searched), each counted once. */
export async function countMarkdown(r: Reader, root: string, paths: string[]): Promise<number> {
  const found = new Set<string>();
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const e of await r.dir(dir)) {
      if (found.size >= MAX_FOUND) return;
      if (e.dir) { if (depth > 0) await walk(e.path, depth - 1); } else if (e.name.endsWith('.md')) found.add(e.path);
    }
  };
  for (const p of paths) {
    const full = await r.inside(root, p);
    if (!full) continue;
    if (full.endsWith('.md') && await r.isFile(full)) found.add(full); else await walk(full, 3);
  }
  return found.size;
}

/** MCP servers by name, from files (`{mcpServers:{…}}` or the map itself) and inline maps. */
export async function countMcp(r: Reader, root: string, from: unknown[]): Promise<number> {
  const names = new Set<string>();
  const add = (o: Obj | undefined) => { if (o) for (const [k, v] of Object.entries(isObj(o.mcpServers) ? o.mcpServers : o)) if (isObj(v)) names.add(k); };
  for (const f of from) {
    if (typeof f !== 'string') { add(obj(f)); continue; }
    // A packed server (.mcpb, .dxt) is one, whatever its name inside.
    if (/\.(?:mcpb|dxt)$/i.test(f)) { names.add(f); continue; }
    const file = await r.inside(root, f);
    if (file) add(await r.json(file));
  }
  return names.size;
}
export const paths = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string');
