import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

export const TOKEN = 'a'.repeat(64);

/** What reached the cloud since `mockCloud` was last called. */
export const calls: { url: string; body: unknown }[] = [];

export function mockCloud(handler: (url: string, body: unknown) => { status: number; json: unknown }) {
  calls.length = 0;
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    const { status, json } = handler(url, body);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => json,
      text: async () => JSON.stringify(json),
    } as unknown as Response;
  });
}

/** Signs the machine in: a license holding TOKEN under STRADO_HOME. */
export function writeLicense(): void {
  fs.mkdirSync(process.env.STRADO_HOME!, { recursive: true });
  fs.writeFileSync(
    path.join(process.env.STRADO_HOME!, 'license.json'),
    JSON.stringify({ code: 'STRADO-TEST-CODE', token: TOKEN, name: 'Tester', deviceId: 'device-1' }),
  );
}
