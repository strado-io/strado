// The files of a self-update: its download, and on macOS the disk image it
// comes in. Kept apart from main.cjs so they can be tested without Electron.
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const DOWNLOAD_IDLE_MS = 60_000;
const DETACH_TRIES = 3;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Fetches `url` into `dest`. Any time in all, but `idleMs` with nothing
 * arriving ends it: a stalled connection would otherwise stay open for good,
 * and no other update could start until the app restarted. */
function download(url, dest, onProgress, { idleMs = DOWNLOAD_IDLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const file = fs.createWriteStream(dest);
    let settled = false;
    let req = null;
    let idle = null;
    // A mid-download connection drop or a write error (disk full, EACCES)
    // fires an async 'error' on `res` or `file` — without these handlers
    // it would be an unhandled error event, crashing the main process.
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      req?.destroy();
      file.close(() => {
        try { fs.rmSync(dest, { force: true }); } catch { /* best-effort cleanup */ }
        reject(err);
      });
    };
    const alive = () => {
      clearTimeout(idle);
      if (!settled) idle = setTimeout(() => fail(new Error('the download stalled')), idleMs);
    };
    file.on('error', fail);
    alive();
    req = mod.get(url, (res) => {
      res.on('error', fail);
      if (res.statusCode !== 200) { res.resume(); fail(new Error(`download HTTP ${res.statusCode}`)); return; }
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      res.on('data', (chunk) => {
        alive();
        got += chunk.length;
        if (total) onProgress(Math.min(100, Math.round((got / total) * 100)));
      });
      res.on('end', () => clearTimeout(idle));
      res.pipe(file);
      file.on('finish', () => {
        if (settled) return;
        settled = true;
        clearTimeout(idle);
        file.close(() => resolve());
      });
    });
    req.on('error', fail);
  });
}

/** What a failed command said, as one line. */
function reasonOf(result) {
  const line = (result.stderr || '').trim().split('\n').pop() || '';
  return line.replace(/^[\w./-]+: (?:[\w ]+ failed - )?/, '') || `exit code ${result.status}`;
}

/** Update images: `run(cmd, args, { timeout })` resolves to { status, stdout,
 * stderr }; `root` is the folder every attempt lives in, and nothing outside
 * it is ever detached or removed. */
function createUpdateFiles({ run, root, retryMs = 1_000 }) {
  /** Mounts under `dir`, or null when that can't be told. */
  async function mountsUnder(dir) {
    // mount prints real paths (/private/var/…), os.tmpdir() a link to them.
    let real;
    try { real = fs.realpathSync(dir); } catch { return []; }
    const res = await run('/sbin/mount', [], { timeout: 10_000 });
    if (res.status !== 0) return null;
    return (res.stdout || '').split('\n')
      .map((line) => / on (.+) \([^()]*\)$/.exec(line)?.[1])
      .filter((at) => at && at.startsWith(`${real}${path.sep}`));
  }

  /** Something may still be reading the volume (Spotlight, a virus scanner):
   * ask a few times, then force it. */
  async function detach(mount) {
    for (let i = 0; i < DETACH_TRIES; i++) {
      if (i > 0) await wait(retryMs);
      if ((await run('hdiutil', ['detach', mount], { timeout: 30_000 })).status === 0) return true;
    }
    return (await run('hdiutil', ['detach', mount, '-force'], { timeout: 30_000 })).status === 0;
  }

  /** Removes one attempt, unless its image is still mounted in it. */
  async function removeAttempt(dir) {
    const mounts = await mountsUnder(dir);
    if (!mounts || mounts.length > 0) return;
    await run('rm', ['-rf', dir], { timeout: 30_000 });
  }

  /** Lets go of what earlier updates left behind: their mounts, then their
   * files. Best effort: a new attempt shares nothing with an old one. */
  async function clearOld() {
    for (const mount of (await mountsUnder(root)) ?? []) await detach(mount);
    let names = [];
    try { names = fs.readdirSync(root); } catch { return; }
    for (const name of names) {
      // attempt-*, and what versions up to 0.1.88 used.
      if (/^(attempt|mnt)-/.test(name) || name === 'Strado.dmg') await removeAttempt(path.join(root, name));
    }
  }

  /** A folder of its own for one attempt. macOS refuses to attach an image
   * file that is still attached ("Resource busy"), so a path is never reused. */
  function newAttempt() {
    fs.mkdirSync(root, { recursive: true });
    return fs.mkdtempSync(path.join(root, 'attempt-'));
  }

  /** Runs `use(mountpoint)` with the image mounted beside it, and unmounts. */
  async function withImage(dmg, use) {
    const mount = fs.mkdtempSync(path.join(path.dirname(dmg), 'mnt-'));
    const res = await run('hdiutil', ['attach', '-nobrowse', '-mountpoint', mount, dmg], { timeout: 60_000 });
    if (res.status !== 0) throw new Error(`could not open the update: ${reasonOf(res)}`);
    try {
      return await use(mount);
    } finally {
      await detach(mount);
    }
  }

  return { clearOld, newAttempt, removeAttempt, withImage };
}

module.exports = { createUpdateFiles, download, reasonOf };
