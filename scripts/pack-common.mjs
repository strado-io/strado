// Steps the packagers (package-mac, package-linux, package-runner) share, so a
// fix to one reaches all of them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.cwd();
export const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
export const step = (name) => console.log(`\n\x1b[36m▸ ${name}\x1b[0m`);
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

const esbuild = (entry, outfile, ...flags) =>
  run('npx', ['esbuild', entry, '--bundle', '--minify', '--platform=node', ...flags, `--outfile=${outfile}`]);
// CJS dependencies under an ESM bundle need a require shim.
const REQUIRE_SHIM = `--banner:js=import{createRequire}from'node:module';const require=createRequire(import.meta.url);`;

/** The server, or the runner around it, as one minified file. node-pty stays external (native). */
export function bundleServer(entry, outfile, ...flags) {
  esbuild(
    entry, outfile, '--format=esm', '--external:node-pty', ...flags,
    // jsonc-parser's CJS entry is a UMD wrapper that calls require() through a
    // factory parameter, which esbuild cannot follow — the './impl/*' requires
    // survived into the bundles of app 0.1.53 and runner 0.1.30, which died on
    // MODULE_NOT_FOUND. Point the bundler at the package's ESM build instead.
    '--alias:jsonc-parser=jsonc-parser/lib/esm/main.js',
    REQUIRE_SHIM,
  );
}

/** ptyd.cjs and the ptyd.version the server compares a running daemon with. */
export function bundlePtyd(dir) {
  esbuild('packages/ptyd/src/main.ts', path.join(dir, 'ptyd.cjs'), '--format=cjs', '--target=node20', '--external:node-pty');
  fs.writeFileSync(path.join(dir, 'ptyd.version'), readJson('packages/ptyd/package.json').version);
}

/** node-pty (prebuilt, N-API) and node-addon-api into `dir`/node_modules. */
export function vendorNodePty(dir) {
  for (const mod of ['node-pty', 'node-addon-api']) {
    fs.cpSync(path.join(ROOT, 'node_modules', mod), path.join(dir, 'node_modules', mod), { recursive: true, dereference: true });
  }
}

/** Starts build/pack over and fills in what the mac and Linux apps have in
 * common: server/, web/ and app/, and the MCP server in bin/. `appPackage` adds
 * fields to the app's package.json. */
export function assembleApp(PACK, appPackage = {}) {
  fs.rmSync(PACK, { recursive: true, force: true });
  for (const dir of ['app', 'server', 'web', 'bin']) fs.mkdirSync(path.join(PACK, dir), { recursive: true });
  const server = path.join(PACK, 'server');

  step('build web + server (tsc/vite)');
  run('npm', ['run', 'build']);

  step('bundle server → single minified file');
  bundleServer('packages/server/dist/index.js', path.join(server, 'server.js'));
  fs.writeFileSync(
    path.join(server, 'package.json'),
    JSON.stringify({ name: 'strado-server', private: true, type: 'module', version: '0.0.0' }),
  );
  fs.cpSync(path.join(ROOT, 'packages/server/hooks'), path.join(server, 'hooks'), { recursive: true });

  step('bundle strado-forward (port forwarding child)');
  esbuild('packages/server/dist/forwardMain.js', path.join(server, 'forward.js'), '--format=esm', '--target=node20', REQUIRE_SHIM);

  step('bundle ptyd daemon');
  bundlePtyd(server);

  step('vendor node-pty (prebuilt, N-API) + node-addon-api');
  vendorNodePty(server);

  step('copy web dist');
  fs.cpSync(path.join(ROOT, 'packages/web/dist'), path.join(PACK, 'web'), { recursive: true });

  step('bundle desktop main/preload + strado MCP (minified)');
  for (const file of ['main.cjs', 'preload.cjs']) {
    esbuild(`packages/desktop/${file}`, path.join(PACK, 'app', file), '--format=cjs', '--external:electron');
  }
  esbuild('packages/server/hooks/strado-mcp.mjs', path.join(PACK, 'bin', 'strado-mcp.cjs'), '--format=cjs');
  // One-release shim: configs still naming the old strado-preview server keep working.
  fs.writeFileSync(path.join(PACK, 'bin', 'preview-mcp.cjs'), "require('./strado-mcp.cjs');\n");
  fs.writeFileSync(
    path.join(PACK, 'app', 'package.json'),
    JSON.stringify({ name: 'strado', productName: 'Strado', private: true, version: readJson('package.json').version, main: 'main.cjs', ...appPackage }),
  );
}
