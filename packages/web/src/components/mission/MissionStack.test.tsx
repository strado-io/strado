import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MissionStack } from './MissionStack';

describe('MissionStack', () => {
  it('reports its height (so the bar\'s popover can open above the whole stack)', () => {
    let cb: ((entries: { contentRect: { height: number } }[]) => void) | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { constructor(f: typeof cb) { cb = f; } observe = observe; disconnect = disconnect; });
    try {
      const onHeight = vi.fn();
      const { unmount } = render(<MissionStack strip={<div>STRIP</div>} onHeight={onHeight} />);
      const stack = screen.getByTestId('mission-stack');
      expect(stack.className).not.toMatch(/absolute|fixed/);
      expect(observe).toHaveBeenCalledWith(stack);
      cb!([{ contentRect: { height: 72 } }]);
      expect(onHeight).toHaveBeenLastCalledWith(72);
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});
