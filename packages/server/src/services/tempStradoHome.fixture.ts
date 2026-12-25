import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach } from 'vitest';

/** For tests: STRADO_HOME is a fresh temp folder (`.path`) in every one. */
export function useTempStradoHome(): { readonly path: string } {
  let dir = '';
  let previous: string | undefined;
  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'strado-home-'));
    previous = process.env.STRADO_HOME;
    process.env.STRADO_HOME = dir;
  });
  afterEach(async () => {
    if (previous === undefined) delete process.env.STRADO_HOME;
    else process.env.STRADO_HOME = previous;
    await fsp.rm(dir, { recursive: true, force: true });
  });
  return { get path() { return dir; } };
}
