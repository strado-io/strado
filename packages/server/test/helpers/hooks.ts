import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';

export const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../hooks');

export type Hit = { url: string; body: any };

function collector(hits: Hit[]): http.Server {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ url: req.url ?? '', body: JSON.parse(body) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return server;
}

/** A temp folder for the running test. */
export async function tempDir(prefix = 'hk-'): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  onTestFinished(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A stand-in for the host's hook socket. */
export async function listenOnSocket(hits: Hit[]): Promise<string> {
  const socketPath = path.join(await tempDir(), 'api.sock');
  await new Promise<void>((resolve) => collector(hits).listen(socketPath, resolve));
  return socketPath;
}

/** A stand-in for the server's port. */
export async function listenOnPort(hits: Hit[]): Promise<number> {
  const server = collector(hits);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('no port');
  return addr.port;
}

/** Runs a hook script with `stdin` as its payload; its exit code. */
export function runHook(script: string, args: string[], env: Record<string, string>, stdin?: unknown): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('node', [path.join(HOOKS, script), ...args], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.stdin.end(stdin === undefined ? undefined : JSON.stringify(stdin));
    child.on('exit', (code) => resolve(code ?? -1));
  });
}
