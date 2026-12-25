import { describe, it, expect } from 'vitest';

/**
 * @vitest-environment node
 *
 * Importing vite.config pulls in vite and esbuild. esbuild's invariant check
 * `new TextEncoder().encode("") instanceof Uint8Array` fails under jsdom because
 * jsdom provides its own TextEncoder that is not a Node.js Uint8Array constructor.
 * The node environment is required to load the config file.
 */
import { proxyTarget } from '../vite.config.js';

describe('proxyTarget', () => {
  it('defaults to the stable instance so bare vite is unchanged', () => {
    expect(proxyTarget({})).toEqual({
      http: 'http://127.0.0.1:7777',
      ws: 'ws://127.0.0.1:7777',
    });
  });

  it('follows STRADO_SERVER_PORT when the dev profile sets it', () => {
    expect(proxyTarget({ STRADO_SERVER_PORT: '7877' })).toEqual({
      http: 'http://127.0.0.1:7877',
      ws: 'ws://127.0.0.1:7877',
    });
  });

  it.each(['', 'abc', '0', '-1', '7877.5'])('falls back to 7777 for %j', (port) => {
    expect(proxyTarget({ STRADO_SERVER_PORT: port })).toEqual({
      http: 'http://127.0.0.1:7777',
      ws: 'ws://127.0.0.1:7777',
    });
  });
});
