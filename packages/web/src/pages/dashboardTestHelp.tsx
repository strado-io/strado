// The Dashboard as its tests render it. It imports the real Dashboard, so a
// test's vi.mock calls (hoisted) must not load this file from a factory.
import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import { Dashboard } from './Dashboard';

export const noop = vi.fn();
export const dashboard = (over: Partial<ComponentProps<typeof Dashboard>> = {}) => (
  <Dashboard
    onNewWorktree={noop} onMenu={noop} onOpenDiff={noop} onCloseOverlays={noop} onDeleteWorktree={noop}
    update={{ phase: 'idle', info: null, progress: 0, error: null, mode: 'swap', onUpdate: noop, onInstall: noop, onDismiss: noop }}
    {...over}
  />
);
