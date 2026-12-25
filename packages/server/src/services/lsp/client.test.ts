import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspClient } from './client.js';

const FAKE = fileURLToPath(new URL('./fakeLsp.fixture.cjs', import.meta.url));

let tmp: string;
let client: LspClient | null;

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lsp-client-')));
  await fs.writeFile(path.join(tmp, 'a.ts'), 'x\n');
  client = null;
});
afterEach(async () => {
  await client?.stop();
  await fs.rm(tmp, { recursive: true, force: true });
});

const start = async (mode = 'normal') => {
  const log = path.join(tmp, 'log');
  client = new LspClient({ argv: [process.execPath, FAKE], root: tmp, env: { ...process.env, FAKE_LSP_MODE: mode, FAKE_LSP_LOG: log } });
  await client.initialize(10_000);
  /** What the server was told about documents: "didOpen a.ts 1". */
  const told = async () => {
    await client!.request('textDocument/hover', {}, 10_000); // it has read everything before this
    return (await fs.readFile(log, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as { method?: string; params: { textDocument: { uri: string; version?: number } } })
      .filter((m) => /did(Open|Change|Close)$/.test(m.method ?? '')).map(({ method, params: { textDocument: d } }) => `${method!.split('/')[1]} ${path.basename(d.uri)} ${d.version ?? ''}`.trim());
  };
  return { c: client, told, at: (f: string) => path.join(tmp, f) };
};

describe('LspClient.sync', () => {
  it('opens a file once for requests at the same time', async () => {
    const { c, told, at } = await start();
    await Promise.all([c.sync(at('a.ts'), 'typescript'), c.sync(at('a.ts'), 'typescript')]);
    expect(await told()).toEqual(['didOpen a.ts 1']);
  });

  it('tells the server about every open file that changed or went, not only the one asked about', async () => {
    const { c, told, at } = await start();
    for (const f of ['b.ts', 'gone.ts']) await fs.writeFile(at(f), 'y\n');
    for (const f of ['a.ts', 'b.ts', 'gone.ts']) await c.sync(at(f), 'typescript');
    await fs.writeFile(at('a.ts'), 'edited by an agent\n');
    await fs.rm(at('gone.ts'));
    await c.sync(at('b.ts'), 'typescript');
    expect((await told()).slice(3).sort()).toEqual(['didChange a.ts 2', 'didClose gone.ts']);
  });
});

describe('LspClient.settle', () => {
  it('has every request wait for the first load to begin, not only the first', async () => {
    const { c, at } = await start('progress');
    await c.sync(at('a.ts'), 'typescript');
    const began = Date.now();
    await Promise.all([c.settle(5_000, 1_000), c.settle(5_000, 1_000).then(() => expect(Date.now() - began).toBeGreaterThan(1_000))]);
  });

  it('a wait that times out leaves nothing behind (a stuck load must not pile up waiters)', async () => {
    client = new LspClient({ argv: [process.execPath, FAKE], root: tmp, env: { ...process.env, FAKE_LSP_MODE: 'progress-stuck' } });
    await client.initialize(10_000);
    await client.sync(path.join(tmp, 'a.ts'), 'typescript');
    await client.settle(400, 300); // the load begins, never ends
    for (let i = 0; i < 5; i++) await client.settle(50, 300);
    expect((client as unknown as { progressWaiters: unknown[] }).progressWaiters).toHaveLength(0);
  });
});
