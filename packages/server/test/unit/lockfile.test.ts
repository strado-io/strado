import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sameLockfile } from '../../src/lockfile';

let tmp: string;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lockfile-'));
});

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('sameLockfile', () => {
  it('returns true when files match', async () => {
    const a = path.join(tmp, 'a.json');
    const b = path.join(tmp, 'b.json');
    await fs.writeFile(a, 'identical content');
    await fs.writeFile(b, 'identical content');
    const result = await sameLockfile(a, b);
    expect(result).toBe(true);
  });

  it('returns false when files differ', async () => {
    const a = path.join(tmp, 'a.json');
    const b = path.join(tmp, 'b.json');
    await fs.writeFile(a, 'one');
    await fs.writeFile(b, 'two');
    const result = await sameLockfile(a, b);
    expect(result).toBe(false);
  });

  it('returns true when both files are missing', async () => {
    const result = await sameLockfile(
      path.join(tmp, 'missing-a.json'),
      path.join(tmp, 'missing-b.json'),
    );
    expect(result).toBe(true);
  });

  it('returns false when only one exists', async () => {
    const a = path.join(tmp, 'a.json');
    await fs.writeFile(a, 'one');
    const result = await sameLockfile(a, path.join(tmp, 'missing.json'));
    expect(result).toBe(false);
  });
});
