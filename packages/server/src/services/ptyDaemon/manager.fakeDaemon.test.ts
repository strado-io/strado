import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeFrame, FrameDecoder } from '@strado/ptyd/protocol';
import { createDaemonTerminalManager } from './manager.js';
import { ensurePtyDaemon, readManifest, releasePtyDaemon } from './supervisor.js';
import type { TerminalManager } from '../terminalManager.js';

// Timing the real daemon only shows under load: a stand-in on its socket
// answers exactly as told.
const here = path.dirname(fileURLToPath(import.meta.url));
const daemonScript = path.resolve(here, '../../../../ptyd/dist/ptyd.cjs');
const NO_PID = 999_999_999; // releasePtyDaemon signals the manifest's pid

type Msg = { type: string; id?: string };
let stateDir: string;
let server: net.Server | null = null;
let manager: (TerminalManager & { destroy(): void }) | null = null;

beforeEach(() => { stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptyd-fake-')); });
afterEach(async () => {
  manager?.destroy();
  manager = null;
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
  releasePtyDaemon(stateDir);
  fs.rmSync(stateDir, { recursive: true, force: true });
});

async function fakeDaemon(version: string, reply: (msg: Msg, socket: net.Socket) => void, helloDelay = 0): Promise<string> {
  const dir = path.join(stateDir, 'ptyd');
  fs.mkdirSync(dir, { recursive: true });
  const socketPath = path.join(dir, 'ptyd.sock');
  server = net.createServer((socket) => {
    const decoder = new FrameDecoder();
    socket.on('error', () => {});
    socket.on('data', (chunk: Buffer) => {
      decoder.push(chunk);
      for (const { message } of decoder.drain()) {
        const msg = message as Msg;
        if (msg.type !== 'hello') { reply(msg, socket); continue; }
        setTimeout(() => {
          if (!socket.destroyed) socket.write(encodeFrame({ type: 'hello-ack', daemonVersion: version, daemonPid: NO_PID }));
        }, helloDelay);
      }
    });
  });
  await new Promise<void>((r) => server!.listen(socketPath, r));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ pid: NO_PID, socketPath, daemonVersion: version, startedAt: 0 }));
  return socketPath;
}

describe('ptyd timing', () => {
  it('a daemon that is slow to answer is adopted, not replaced', async () => {
    await fakeDaemon('99.0.0', () => {}, 1_500);
    expect((await ensurePtyDaemon({ stateDir, daemonScript })).daemonVersion).toBe('99.0.0');
    expect(readManifest(stateDir)!.pid).toBe(NO_PID);
  }, 15_000);

  it('a session that ended before ensure() returned still reports its exit', async () => {
    await fakeDaemon('99.0.0', (msg, socket) => {
      if (msg.type === 'list') socket.write(encodeFrame({ type: 'list-reply', sessions: [] }));
      if (msg.type === 'open') {
        socket.write(Buffer.concat([
          encodeFrame({ type: 'open-ack', id: msg.id, pid: 4242 }),
          encodeFrame({ type: 'exit', id: msg.id, code: 3 }),
        ]));
      }
    });
    const ended: string[] = [];
    manager = await createDaemonTerminalManager({ stateDir, daemonScript, onExit: (key) => ended.push(key) });
    const key = '/tmp\0run';
    await manager.ensure(key, '/tmp', { file: '/bin/true', args: [] });
    // As the callers do: listen once ensure() has returned.
    const code = await new Promise((resolve) => {
      manager!.onExit(key, resolve);
      setTimeout(() => resolve('no exit'), 1_000);
    });
    expect(code).toBe(3);
    expect(manager.status(key)).toEqual({ status: 'exited', pid: null, exitCode: 3 });
    expect(ended).toEqual([key]);
  }, 15_000);

  it('an upgrade that loses the daemon for good ends its sessions instead of leaving them running', async () => {
    const key = '/tmp\0shell';
    await fakeDaemon('0.2.0', (msg, socket) => {
      if (msg.type === 'list') socket.write(encodeFrame({ type: 'list-reply', sessions: [{ id: key, pid: NO_PID, cols: 80, rows: 24 }] }));
      if (msg.type === 'prepare-upgrade') {
        socket.end(encodeFrame({ type: 'upgrade-prepared', result: { ok: true, successorPid: NO_PID } }));
        server!.close();
        // No successor comes, and none can be started: the state folder is unusable.
        fs.rmSync(path.join(stateDir, 'ptyd'), { recursive: true, force: true });
        fs.writeFileSync(path.join(stateDir, 'ptyd'), '');
      }
    });
    const ended: string[] = [];
    manager = await createDaemonTerminalManager({ stateDir, daemonScript, daemonReplaced: () => false, onExit: (k) => ended.push(k) });
    expect(manager.status(key).status).toBe('exited');
    expect(ended).toEqual([key]);
  }, 30_000);
});
