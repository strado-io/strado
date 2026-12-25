import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { buildApp, buildDeps } from '../app.js';

/** For tests: in every one, the app on a machine that is signed in to Strado. */
export function useLicensedApp() {
  let tmp: string;
  let home: string;
  let prevHome: string | undefined;
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeEach(async () => {
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'licensed-app-')));
    home = path.join(tmp, 'strado-home');
    await fs.mkdir(home, { recursive: true });
    // token() reads license.json straight off disk, so a well-formed one here
    // is enough to get past it without mocking fetch.
    await fs.writeFile(
      path.join(home, 'license.json'),
      JSON.stringify({ token: 'a'.repeat(64), name: 'Test User', deviceId: 'device-1234', email: 'test@example.com' }),
    );
    prevHome = process.env.STRADO_HOME;
    process.env.STRADO_HOME = home;
    app = await buildApp(await buildDeps({ configDir: path.join(tmp, 'config'), homeStateDir: path.join(tmp, 'state') }));
  });
  afterEach(async () => {
    await app.close();
    if (prevHome === undefined) delete process.env.STRADO_HOME;
    else process.env.STRADO_HOME = prevHome;
    vi.unstubAllGlobals();
    await fs.rm(tmp, { recursive: true, force: true });
  });
  return { get app() { return app; }, get tmp() { return tmp; }, get home() { return home; } };
}
