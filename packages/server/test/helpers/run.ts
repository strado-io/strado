import net from 'node:net';
import { once } from 'node:events';
import type { StartOptions } from '../../src/services/processManager';
import { shQuote } from '../../src/shell';

// Not the port the system hands out (listen(0)): between closing it here and the
// child binding it, any other test's connection can be given the same one. These
// sit below both macOS's and Linux's automatic ranges, so nothing takes them by chance.
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    const srv = net.createServer();
    const free = await new Promise<boolean>((resolve) => {
      srv.once('error', () => resolve(false));
      srv.listen(port, () => resolve(true));
    });
    if (!free) continue;
    srv.close();
    await once(srv, 'close');
    return port;
  }
}

/** A node script as a run: what the start route starts, minus the login shell. */
export const nodeRun = (key: string, script: string, port: number): StartOptions => ({
  key, cwd: process.cwd(), command: '/bin/sh', args: ['-c', `exec ${shQuote(process.execPath)} -e ${shQuote(script)}`],
  env: {}, port, shell: { file: '/bin/sh', args: [] },
});
