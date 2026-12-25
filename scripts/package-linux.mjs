// Builds the distributable Linux (x64) app: bundled+minified JS, a pinned
// Node runtime for the server child, prebuilt node-pty, then electron-builder
// → AppImage + .deb. MUST run on a Linux x64 host (native node-pty prebuild +
// a Linux `node` for the pinned runtime). Run from the repo root:
//   node scripts/package-linux.mjs
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, assembleApp, run, step } from './pack-common.mjs';

const PACK = path.join(ROOT, 'build', 'pack');

if (process.platform !== 'linux') {
  console.error('package-linux.mjs must run on Linux x64 (native node-pty + pinned node).');
  process.exit(1);
}

// electron-builder rejects a .deb without a homepage.
assembleApp(PACK, { homepage: 'https://strado.io' });

// node-pty 1.2.x ships a linux-x64 prebuild (prebuilds/linux-x64/pty.node);
// 1.1.x compiled from source to build/Release/pty.node. Accept either — the
// runtime loads build/Release first, then prebuilds/<platform>-<arch>.
// (spawn-helper is macOS-only; Linux uses forkpty directly.)
const ptyCandidates = [
  path.join(PACK, 'server', 'node_modules/node-pty/prebuilds/linux-x64/pty.node'),
  path.join(PACK, 'server', 'node_modules/node-pty/build/Release/pty.node'),
];
if (!ptyCandidates.some((p) => fs.existsSync(p))) {
  console.error(`missing node-pty binding (looked at ${ptyCandidates.join(', ')}) — run npm install on this Linux x64 box first.`);
  process.exit(1);
}

step('pin the Node runtime');
const bundledNode = path.join(PACK, 'bin', 'node');
fs.cpSync(process.execPath, bundledNode);
fs.chmodSync(bundledNode, 0o755);
// The macOS build shipped 0.1.24 with Homebrew's ~70 KB stub Node instead of a
// real one, and nothing noticed until the app failed to start on a tester's
// machine. Same trap here: only bundle a Node that actually runs, and refuse
// anything linking a library that will not exist on the target box (`ldd`
// prints "not found" for those; system libs under /lib and /usr/lib are fine).
{
  let version;
  try {
    version = execFileSync(bundledNode, ['--version'], { encoding: 'utf8' }).trim();
  } catch (err) {
    throw new Error(
      `bundled Node at ${bundledNode} does not run (${(err.message || '').split('\n')[0]}).\n` +
        `  source: ${process.execPath}\n  Build with a self-contained Node (nvm or nodejs.org).`,
    );
  }
  const missing = execFileSync('ldd', [bundledNode], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes('not found'));
  if (missing.length) {
    throw new Error(`bundled Node has unresolved libraries:\n${missing.join('\n')}`);
  }
  console.log(`  node ${version}, ${(fs.statSync(bundledNode).size / 1e6).toFixed(1)} MB, all libraries resolve`);
}

// NOTE: cmdwatch is macOS-only (CGEventSourceFlagsState) and is intentionally
// NOT compiled or shipped on Linux — main.cjs guards startCmdWatch to darwin.

step('electron-builder → AppImage + .deb (x64, unsigned)');
// --publish never: on CI machines electron-builder otherwise auto-enters
// publish mode and demands GH_TOKEN. Releases go through the private runbook.
run('npx', ['electron-builder', '--config', 'electron-builder.yml', '--linux', 'AppImage', 'deb', '--x64', '--publish', 'never']);

// Fails the build when the bundled server does not start (why: see the script).
step('smoke: the packaged server boots and answers /api/health');
run('node', ['scripts/smoke-packaged-server.mjs', path.join(ROOT, 'release', 'linux-unpacked', 'resources')]);

console.log('\n\x1b[32m✓ artifacts in release/\x1b[0m');

for (const f of fs.readdirSync(path.join(ROOT, 'release'))) {
  if (!/\.(AppImage|deb)$/.test(f)) continue;
  const buf = fs.readFileSync(path.join(ROOT, 'release', f));
  console.log(`${f}`);
  console.log(`  sha256: ${crypto.createHash('sha256').update(buf).digest('hex')}`);
  console.log(`  size:   ${(buf.length / 1e6).toFixed(1)} MB`);
}
