// What Codex has on record about a hook. It runs a person's hook only when
// [hooks.state."<source>:<event>:<group>:<index>"] in config.toml holds the hash
// of that hook as it is now. The person puts it there with /hooks; Strado reads
// it and never writes it. The hash was worked out from `codex app-server`
// (hooks/list) in 0.179.0.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isObj, own, str, type Obj } from './read.js';
import type { RawHook } from './hooks.js';

export const APPROVE = 'Codex skips it until you approve it. Type /hooks in Codex.';

const snake = (event: string) => event.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();

/** What Codex may call a file; a linked ~/.codex has two paths. */
export async function sourcesOf(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  return [file, path.join(await fs.realpath(dir).catch(() => dir), path.basename(file))];
}
export const record = (state: Obj, sources: string[], event: string, group: number, index: number): Obj | undefined =>
  sources.map((s) => own(state, `${s}:${snake(event)}:${group}:${index}`)).find(isObj);
/** Whether anything is on record at a place in this group, from `index` on. */
export const recorded = (state: Obj, sources: string[], event: string, group: number, index = 0): boolean =>
  sources.some((s) => { const at = `${s}:${snake(event)}:${group}:`; return Object.keys(state).some((k) => k.startsWith(at) && Number(k.slice(at.length)) >= index); });

const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop', 'Interrupt']);
const HASHED = new Set(['type', 'command', 'timeout', 'async', 'statusMessage']);
/** Keys in order, as Codex has them. */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** The hash of a command hook, or nothing for one with settings whose part in it isn't known. */
export function codexHash({ event, entry, on }: RawHook): string | undefined {
  if (!entry || (entry.type ?? 'command') !== 'command' || Object.keys(entry).some((k) => !HASHED.has(k))) return undefined;
  const short = event === 'SessionEnd' || event === 'Interrupt';
  const given = typeof entry.timeout === 'number' ? Math.max(1, entry.timeout) : short ? 1 : 600;
  const hook = { ...entry, type: 'command', async: entry.async === true, timeout: short ? Math.min(3, given) : given };
  const said = { event_name: snake(event), ...(on !== undefined && !NO_MATCHER.has(event) ? { matcher: on } : {}), hooks: [hook] };
  return `sha256:${crypto.createHash('sha256').update(JSON.stringify(sorted(said))).digest('hex')}`;
}

/** Approved, and not changed since. */
export function approved(raw: RawHook, decided: Obj): boolean {
  const hash = str(decided.trusted_hash);
  const now = codexHash(raw);
  return !!hash && (!now || hash === now);
}
