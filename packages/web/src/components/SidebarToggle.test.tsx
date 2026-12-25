import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSidebarCollapsed, setSidebarCollapsed } from '../lib/sidebarStore';
import { OpenSidebarButton } from './SidebarToggle';

beforeEach(() => { setSidebarCollapsed(true); });
afterEach(() => { delete (window as { strado?: unknown }).strado; });

describe('OpenSidebarButton', () => {
  it('leaves a draggable slot for the traffic lights in the macOS shell', () => {
    (window as { strado?: unknown }).strado = { insetTitleBar: true };
    const { container } = render(<OpenSidebarButton />);
    expect(container.querySelector('[style*="width: 72px"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
    expect(getSidebarCollapsed()).toBe(false);
  });

  // macOS hides the lights in full screen; the room for them would be a blank gap.
  it('drops the slot in full screen, and brings it back on leaving', () => {
    let notify: (on: boolean) => void = () => {};
    (window as { strado?: unknown }).strado = {
      insetTitleBar: true,
      isFullScreen: () => true,
      onFullScreen: (cb: (on: boolean) => void) => { notify = cb; return () => {}; },
    };
    const { container } = render(<OpenSidebarButton />);
    expect(container.querySelector('[style*="width: 72px"]')).toBeNull();
    act(() => notify(false));
    expect(container.querySelector('[style*="width: 72px"]')).not.toBeNull();
  });

  it('renders nothing while the sidebar shows', () => {
    setSidebarCollapsed(false);
    const { container } = render(<OpenSidebarButton />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is just the button in a browser', () => {
    const { container } = render(<OpenSidebarButton />);
    expect(container.querySelector('[style*="width: 72px"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open sidebar' })).toBeInTheDocument();
  });
});
