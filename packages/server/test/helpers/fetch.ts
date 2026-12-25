import { vi } from 'vitest';

/** Answers each fetch with the next handler; the last one answers the rest. */
export function mockFetchSequence(handlers: Array<(url: string) => Response>) {
  let i = 0;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    return handlers[Math.min(i++, handlers.length - 1)](url);
  });
}
