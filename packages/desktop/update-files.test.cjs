const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createUpdateFiles, download, reasonOf } = require('./update-files.cjs');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'upd-files-')));
const serve = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
};
const run = (cmd, args) => new Promise((resolve) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('error', () => resolve({ status: -1, stdout, stderr }));
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});

test('a download that stops arriving fails instead of hanging, and leaves no file', async () => {
  const s = await serve((_q, res) => { res.writeHead(200, { 'content-length': '100' }); res.write('some'); });
  const dest = path.join(tmp(), 'a.dmg');
  await assert.rejects(download(s.url, dest, () => {}, { idleMs: 100 }), /stalled/);
  assert.equal(fs.existsSync(dest), false);
  s.close();
});

test('a slow download that keeps arriving outlives the idle limit', async () => {
  const s = await serve((_q, res) => {
    res.writeHead(200, { 'content-length': '6' });
    let n = 0;
    const timer = setInterval(() => { res.write('x'); if (++n === 6) { clearInterval(timer); res.end(); } }, 60);
  });
  const dest = path.join(tmp(), 'a.dmg');
  const seen = [];
  await download(s.url, dest, (pct) => seen.push(pct), { idleMs: 200 });
  assert.equal(fs.readFileSync(dest, 'utf8'), 'xxxxxx');
  assert.equal(seen.at(-1), 100);
  s.close();
});

test('the reason is what the command said, without its own name', () => {
  assert.equal(reasonOf({ status: 1, stderr: 'hdiutil: attach failed - Resource busy\n' }), 'Resource busy');
  assert.equal(reasonOf({ status: 1, stderr: 'cp: /x/Strado.app: No space left on device\n' }), '/x/Strado.app: No space left on device');
  assert.equal(reasonOf({ status: 5, stderr: '' }), 'exit code 5');
});

test('when mounts cannot be listed, nothing is removed', async () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'attempt-old'));
  const calls = [];
  const files = createUpdateFiles({ root, retryMs: 1, run: async (cmd) => { calls.push(cmd); return { status: 1, stdout: '', stderr: '' }; } });
  await files.clearOld();
  assert.equal(calls.includes('rm'), false);
});

test('detaching is retried, then forced', async () => {
  const root = tmp();
  const calls = [];
  const files = createUpdateFiles({
    root, retryMs: 1,
    run: async (cmd, args) => { calls.push([cmd, ...args]); return { status: args[0] === 'detach' && !args.includes('-force') ? 16 : 0, stdout: '', stderr: '' }; },
  });
  const dir = files.newAttempt();
  assert.equal(await files.withImage(path.join(dir, 'Strado.dmg'), async () => 'used'), 'used');
  const detaches = calls.filter((c) => c[1] === 'detach');
  assert.equal(detaches.length, 4);
  assert.deepEqual(detaches.map((c) => c.includes('-force')), [false, false, false, true]);
});

// The real thing, with a tiny image of our own.
test('an image left mounted by an earlier update does not stop the next one', { skip: process.platform !== 'darwin' }, async () => {
  const base = tmp();
  const root = path.join(base, 'strado-update');
  const src = path.join(base, 'src');
  fs.mkdirSync(src);
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(src, 'hello.txt'), 'hi');
  // As 0.1.88 left it: the one fixed file, still mounted.
  const old = path.join(root, 'Strado.dmg');
  execFileSync('hdiutil', ['create', '-quiet', '-srcfolder', src, '-volname', 'UpdTest', old]);
  const outside = path.join(base, 'outside');
  const other = path.join(base, 'other.dmg');
  fs.copyFileSync(old, other);
  const oldMount = path.join(root, 'mnt-old');
  const attach = (dmg, at) => { fs.mkdirSync(at); execFileSync('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', at, dmg]); };
  attach(old, oldMount);
  attach(other, outside);
  try {
    const files = createUpdateFiles({ run, root, retryMs: 50 });
    await assert.rejects(files.withImage(old, async () => {}), /could not open the update/);

    await files.clearOld();
    assert.deepEqual(fs.readdirSync(root), []);
    assert.equal(fs.readFileSync(path.join(outside, 'hello.txt'), 'utf8'), 'hi'); // not ours: untouched

    const dir = files.newAttempt();
    const dmg = path.join(dir, 'Strado.dmg');
    fs.copyFileSync(other, dmg);
    assert.equal(await files.withImage(dmg, async (at) => fs.readFileSync(path.join(at, 'hello.txt'), 'utf8')), 'hi');
    await files.removeAttempt(dir);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    for (const at of [oldMount, outside]) { try { execFileSync('hdiutil', ['detach', '-quiet', '-force', at], { stdio: 'ignore' }); } catch { /* not mounted */ } }
    fs.rmSync(base, { recursive: true, force: true });
  }
});
