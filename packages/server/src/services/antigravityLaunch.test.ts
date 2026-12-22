import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentSpawnSpec } from './agentSpawn.js';
import { antigravityCommand, lastAntigravityConversation, prepareAntigravity, probeAntigravityServer, resetAntigravityProbe, writeAntigravityTools } from './antigravityLaunch.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let home: string;
let wt: string;

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-')));
  wt = path.join(home, 'repo', 'wt é #1');
  fs.mkdirSync(path.join(wt, 'child'), { recursive: true });
});
afterEach(() => { resetAntigravityProbe(); fs.rmSync(home, { recursive: true, force: true }); });

/** agy 1.6.2's own index, only the columns Strado reads. */
function chats(rows: { n: number; at: string; folders: string[]; steps?: number; parent?: string; file?: boolean; archived?: boolean }[]) {
  const root = path.join(home, '.gemini', 'antigravity-cli');
  for (const d of ['conversations', 'annotations']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const db = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries (conversation_id text, step_count integer, last_modified_time datetime, workspace_uris text, parent_conversation_id text)');
  for (const r of rows) {
    db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?)').run(id(r.n), r.steps ?? 2, r.at, JSON.stringify(r.folders.map((f) => pathToFileURL(f).href)), r.parent ?? '');
    if (r.file !== false) fs.writeFileSync(path.join(root, 'conversations', `${id(r.n)}.db`), '');
    if (r.archived) fs.writeFileSync(path.join(root, 'annotations', `${id(r.n)}.pbtxt`), 'title:"x" archived:true');
  }
  db.close();
}

describe('the conversation a tab continues', () => {
  it('is the newest one started in exactly this folder, never a parent’s or a child’s', () => {
    chats([
      { n: 1, at: '2026-01-01', folders: [wt] },
      { n: 2, at: '2026-01-02', folders: [wt, path.join(home, 'antigravity-tools')] },
      { n: 3, at: '2026-01-03', folders: [path.dirname(wt)] },
      { n: 4, at: '2026-01-04', folders: [path.join(wt, 'child')] },
      { n: 5, at: '2026-01-05', folders: ['/other', wt] }, // another project's, with this folder added
    ]);
    expect(lastAntigravityConversation(wt, home)).toBe(id(2));
    expect(lastAntigravityConversation(path.join(home, 'repo'), home)).toBe(id(3));
  });

  it('skips empty, archived, deleted and subagent ones', () => {
    chats([
      { n: 1, at: '2026-01-01', folders: [wt] },
      { n: 2, at: '2026-01-02', folders: [wt], steps: 0 },
      { n: 3, at: '2026-01-03', folders: [wt], archived: true },
      { n: 4, at: '2026-01-04', folders: [wt], file: false },
      { n: 5, at: '2026-01-05', folders: [wt], parent: id(1) },
    ]);
    expect(lastAntigravityConversation(wt, home)).toBe(id(1));
  });

  it('a link to the worktree is the worktree', () => {
    chats([{ n: 1, at: '2026-01-01', folders: [wt] }]);
    fs.symlinkSync(wt, path.join(home, 'link'));
    expect(lastAntigravityConversation(path.join(home, 'link'), home)).toBe(id(1));
  });

  it('none, or an index it can’t read, starts fresh', () => {
    expect(lastAntigravityConversation(wt, home)).toBeNull();
    fs.mkdirSync(path.join(home, '.gemini', 'antigravity-cli'), { recursive: true });
    fs.writeFileSync(path.join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'), 'not a database');
    expect(lastAntigravityConversation(wt, home)).toBeNull();
  });
});

describe('the launch command', () => {
  const run = (command: string, bin?: string) => {
    try {
      return { out: execFileSync('/bin/sh', ['-c', command], { encoding: 'utf8', env: { HOME: home, PATH: `/usr/bin:/bin${bin ? `:${bin}` : ''}` } }), code: 0 };
    } catch (e) { const r = e as { stdout: string; status: number }; return { out: r.stdout, code: r.status }; }
  };
  const fakeAgy = (dir: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'agy'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  };

  it('finds agy where its installer puts it, and passes every word as it is', () => {
    fakeAgy(path.join(home, '.local', 'bin'));
    const cmd = antigravityCommand({ noServer: true, toolsDir: "/it's here", conversation: id(1) }, " '--model' 'a b $HOME'");
    expect(run(cmd).out.trimEnd().split('\n')).toEqual(['--no-server', '--add-dir', "/it's here", `--conversation=${id(1)}`, '--model', 'a b $HOME']);
  });

  it('says how to install it on a machine that has none', () => {
    const r = run(antigravityCommand({}));
    expect(r.code).toBe(127);
    expect(r.out).toContain('Antigravity is not installed on this machine');
    expect(r.out).toContain('antigravity.google/cli/install.sh');
  });

  it('never leans on --continue, which also takes a parent or child folder’s chat', () => {
    expect(agentSpawnSpec('antigravity', '1', wt, '', { conversation: id(1) })!.args[2]).not.toContain('--continue');
    expect(agentSpawnSpec('antigravity', '1', wt)!.args[2]).toMatch(/ agy$/);
  });
});

describe('prepareAntigravity', () => {
  it('only the primary tab continues; every tab gets Strado’s MCP folder, and --no-server when this agy has it', async () => {
    chats([{ n: 1, at: '2026-01-01', folders: [wt] }]);
    await probeAntigravityServer(async () => '  --no-server   Run with an embedded language server');
    const o = { homeStateDir: path.join(home, 'state'), home, worktreePath: wt };
    const toolsDir = path.join(home, 'state', 'antigravity-tools');
    expect(await prepareAntigravity({ ...o, sessionId: '1' })).toEqual({ noServer: true, toolsDir, conversation: id(1) });
    expect(await prepareAntigravity({ ...o, sessionId: '2' })).toEqual({ noServer: true, toolsDir, conversation: null });
    // Only our own folder is written: nothing of agy's, nothing in the worktree.
    expect(fs.readdirSync(wt)).toEqual(['child']);
    expect(fs.readdirSync(path.join(home, '.gemini'))).toEqual(['antigravity-cli']);
  });

  it('an older agy starts without the flag', async () => {
    await probeAntigravityServer(async () => '  --continue');
    expect((await prepareAntigravity({ homeStateDir: home, home, worktreePath: wt, sessionId: '1' })).noServer).toBe(false);
  });

  it('the folder holds the strado server and is repaired when it names another install', async () => {
    const dir = await writeAntigravityTools(home);
    const file = path.join(dir, '.agents', 'mcp_config.json');
    const good = fs.readFileSync(file, 'utf8');
    expect(JSON.parse(good).mcpServers.strado).toEqual({ command: 'node', args: [expect.stringMatching(/hooks\/strado-mcp\.mjs$/)] });
    fs.writeFileSync(file, good.replace('hooks/', 'old/'));
    await writeAntigravityTools(home);
    expect(fs.readFileSync(file, 'utf8')).toBe(good);
  });
});
