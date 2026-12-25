import { describe, it, expect } from 'vitest';
import { findFreePort } from './ports.js';

describe('findFreePort', () => {
  it('never hands out the instance\'s own port', async () => {
    const port = await findFreePort(7877, new Set(), 7877);
    expect(port).not.toBe(7877);
    expect(port).toBeGreaterThan(7877);
  });
});
