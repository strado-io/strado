import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { applyProxyFromEnv, proxyFromEnv } from '../src/proxy.js';

const original = getGlobalDispatcher();
afterEach(() => { setGlobalDispatcher(original); vi.unstubAllEnvs(); });

describe('runner proxy', () => {
  it('reads the usual variables, uppercase first', () => {
    expect(proxyFromEnv({})).toBeNull();
    expect(proxyFromEnv({ http_proxy: 'http://p:3128' })).toBe('http://p:3128');
    expect(proxyFromEnv({ HTTPS_PROXY: 'http://a:1', HTTP_PROXY: 'http://b:2' })).toBe('http://a:1');
  });
  it('installs an env-driven dispatcher for fetch when a proxy is set', () => {
    const before = getGlobalDispatcher();
    expect(applyProxyFromEnv({})).toBeNull();
    expect(getGlobalDispatcher()).toBe(before);
    expect(applyProxyFromEnv({ HTTPS_PROXY: 'http://proxy.corp:3128' })).toBe('http://proxy.corp:3128');
    expect(getGlobalDispatcher()).not.toBe(before);
    expect(getGlobalDispatcher().constructor.name).toBe('EnvHttpProxyAgent');
  });
  it("reaches the runner's own server directly, with no NO_PROXY set", async () => {
    vi.stubEnv('HTTP_PROXY', 'http://127.0.0.1:1'); // nothing listens there
    vi.stubEnv('http_proxy', 'http://127.0.0.1:1');
    vi.stubEnv('NO_PROXY', '');
    vi.stubEnv('no_proxy', '');
    vi.resetModules(); // it installs its dispatcher once
    const fresh = await import('../src/proxy.js');
    const server = http.createServer((_q, r) => r.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      fresh.applyProxyFromEnv();
      const { port } = server.address() as AddressInfo;
      const { fetch } = await import('undici');
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
      expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('ok');
      await expect(fetch('http://elsewhere.invalid/')).rejects.toThrow();
    } finally {
      server.close();
    }
  });
});
