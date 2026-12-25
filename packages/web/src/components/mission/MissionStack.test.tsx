import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MissionStack } from './MissionStack';

describe('MissionStack', () => {
  it('holds the strip, in flow', () => {
    render(<MissionStack strip={<div>STRIP</div>} />);
    const stack = screen.getByTestId('mission-stack');
    expect(stack.textContent).toBe('STRIP');
    expect(stack.className).not.toMatch(/absolute|fixed/);
  });
  it('never hides: no yielded state; the strip stays visible and clickable', () => {
    render(<MissionStack strip={<button type="button">PILL</button>} />);
    const stack = screen.getByTestId('mission-stack');
    expect(stack.className).not.toMatch(/\binvisible\b/);
    expect(stack).not.toHaveAttribute('aria-hidden');
    expect(stack).not.toHaveAttribute('inert');
  });

  it('reports its height (so the bar\'s popover can open above the whole stack)', () => {
    let cb: ((entries: { contentRect: { height: number } }[]) => void) | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { constructor(f: typeof cb) { cb = f; } observe = observe; disconnect = disconnect; });
    try {
      const onHeight = vi.fn();
      const { unmount } = render(<MissionStack strip={<div>STRIP</div>} onHeight={onHeight} />);
      expect(observe).toHaveBeenCalledWith(screen.getByTestId('mission-stack'));
      cb!([{ contentRect: { height: 72 } }]);
      expect(onHeight).toHaveBeenLastCalledWith(72);
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});
