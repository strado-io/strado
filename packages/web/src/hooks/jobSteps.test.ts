import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const job = vi.hoisted(() => ({ handler: null as ((evt: { type: string; data: unknown }) => void) | null }));
vi.mock('../eventStream', () => ({ subscribeJob: (_id: string, h: typeof job.handler) => { job.handler = h; return () => {}; } }));

import { useJobSteps } from './jobSteps';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useJobSteps', () => {
  it.each([['error', { message: 'no' }], ['done', { result: {} }]])('the clock runs with the job and stops at its end (%s)', (type, data) => {
    const { result } = renderHook(() => useJobSteps('j1'));
    act(() => { vi.advanceTimersByTime(12_000); });
    expect(result.current.elapsed).toBe(12);
    act(() => { job.handler!({ type, data }); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current.elapsed).toBe(12);
  });
});
