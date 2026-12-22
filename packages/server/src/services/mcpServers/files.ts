// Reading the agents' files, and changing one entry in one of them.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse, type ParseError } from 'jsonc-parser';
import { AppError } from '../../errors.js';
import { editFileGuarded, resolveWriteTarget } from '../agentConfig/engine.js';
import { setJson } from './jsonEdit.js';
import { parseToml, setToml, TomlError, type TomlValue } from './toml.js';
import { Refusal } from './values.js';
import { equal, isObject, type Raw } from './agents.js';

/** `json`: the agent reads it with JSON.parse, so comments make it unreadable to it. */
export type Format = 'json' | 'jsonc' | 'toml';
export type File = { path: string; format: Format };

export const tilde = (home: string, file: string) => (file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);

/** The parsed file; `{}` when it is missing or empty. Errors never quote it: it holds credentials. */
export function parseDoc(format: Format, text: string | null): Raw {
  if (!text?.trim()) return {};
  if (format === 'toml') {
    try { return parseToml(text).value; } catch (err) { throw err instanceof TomlError ? new Refusal(`has a mistake on ${err.message}`) : err; }
  }
  const errors: ParseError[] = [];
  const root: unknown = parse(text, errors, { allowTrailingComma: format === 'jsonc', disallowComments: format === 'json' });
  if (errors.length) throw new Refusal(`has a mistake on line ${text.slice(0, errors[0]!.offset).split('\n').length}`);
  if (!isObject(root)) throw new Refusal('isn’t a list of settings');
  return root;
}

export async function readDoc(file: File): Promise<Raw> {
  let text: string | null = null;
  try { text = await fsp.readFile(file.path, 'utf8'); } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Refusal('can’t be read');
  }
  return parseDoc(file.format, text);
}

export const at = (root: unknown, where: string[]): unknown => where.reduce<unknown>((v, k) => (isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined), root);

type Change = { path: string[]; value: unknown };
/** The smallest set of changes, so what the person wrote around them stays. */
function changes(from: unknown, to: unknown, where: string[]): Change[] {
  if (equal(from, to)) return [];
  if (!isObject(from) || !isObject(to)) return [{ path: where, value: to }];
  return [
    ...Object.keys(from).filter((k) => to[k] === undefined).map((k) => ({ path: [...where, k], value: undefined })),
    ...Object.entries(to).filter(([, v]) => v !== undefined).flatMap(([k, v]) => changes(from[k], v, [...where, k])),
  ];
}
/** A copy with one entry set or taken out, to compare with. */
function withEntry(root: Raw, where: string[], value: unknown): Raw {
  const [k, ...rest] = where as [string, ...string[]];
  const out = { ...root };
  if (rest.length) out[k] = withEntry(isObject(root[k]) ? root[k] as Raw : {}, rest, value);
  else if (value === undefined) delete out[k];
  else out[k] = value;
  return out;
}

/** The text with only that entry changed, or a refusal. */
export function setEntry(format: Format, text: string | null, where: string[], value: unknown): string {
  const before = parseDoc(format, text);
  for (let n = 1; n < where.length; n++) {
    const parent = at(before, where.slice(0, n));
    if (parent !== undefined && !isObject(parent)) throw new Refusal(`has something else where “${where.slice(0, n).join('.')}” should be`);
  }
  if (value === undefined && at(before, where) === undefined) return text ?? '';
  let out = text?.trim() ? text : format === 'toml' ? '' : '{}\n';
  try {
    for (const c of changes(at(before, where), value, where)) {
      out = format === 'toml' ? setToml(out, c.path, c.value as TomlValue | undefined) : setJson(out, c.path, c.value);
    }
  } catch (err) {
    throw err instanceof TomlError ? new Refusal(`can’t be changed safely (${err.message}). Change it in the file`) : err;
  }
  // Read it back: this one entry changed, as asked, and nothing else did.
  let after: Raw | null = null;
  try { after = parseDoc(format, out); } catch { /* refused below */ }
  if (!after || !equal(withEntry(before, where, value), withEntry(after, where, at(after, where)))) {
    throw new Refusal('can’t be changed safely. Change it in the file');
  }
  return out;
}

/** One read, edit and write under the file's lock. `edit` throws to leave the file alone. */
export async function editDoc(file: File, home: string, edit: (text: string | null) => string): Promise<void> {
  const name = tilde(home, file.path);
  try {
    // Nothing to change writes nothing, not even an empty new file.
    await editFileGuarded(await resolveWriteTarget(file.path), (text) => { const next = edit(text); return next === (text ?? '') ? null : next; });
  } catch (err) {
    if (err instanceof Refusal) throw new Refusal(/^[a-z]/.test(err.message) ? `${name} ${err.message}.` : err.message);
    if (err instanceof AppError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    throw new Refusal(code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? `Strado isn’t allowed to change ${name}.` : `Strado couldn’t change ${name}${code ? ` (${code})` : ''}.`);
  }
}
