// What the Dashboard's end-to-end tests stand on: a workspace, and an in-memory
// Focus store. Load it with `await vi.hoisted(() => import('./dashboardTestFakes'))`
// so vi.mock factories can use it; it must not import the Dashboard.
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

// The workspace a test sees.
export const wsMock = {
  id: 'default',
  all: [] as { id: string; name: string }[],
  switchTo: (() => {}) as (id: string) => void,
};
export const workspaceModule = {
  useWorkspace: () => ({
    workspace: { id: wsMock.id, name: wsMock.id === 'default' ? 'Default' : 'Other', color: 'zinc', icon: 'DF', defaultPortBase: 3000, logDir: null },
    allWorkspaces: wsMock.all,
    switchTo: (id: string) => wsMock.switchTo(id),
  }),
};

// Standing in for the server's Focuses, so opens can be seen landing in the active one.
type F = { id: string; name: string; members: string[]; createdAt: string; lastActiveAt: string };
const state = { focuses: [] as F[] };
export const fakeFocuses = {
  state,
  reset(focuses: F[] = []) { state.focuses = focuses; for (const fn of Object.values(this.api)) fn.mockClear(); },
  api: {
    list: vi.fn(async () => state.focuses),
    create: vi.fn(async (_ws: string, body: { name: string; members?: string[] }) => {
      const f: F = { id: `f${state.focuses.length + 1}`, name: body.name, members: [...new Set(body.members ?? [])], createdAt: 't', lastActiveAt: 't' };
      state.focuses = [...state.focuses, f];
      return f;
    }),
    update: vi.fn(async (_ws: string, id: string, patch: { name?: string; addMembers?: string[]; removeMembers?: string[]; touch?: boolean }) => {
      const f = state.focuses.find((x) => x.id === id);
      if (!f) throw new Error(`focus ${id} not found`);
      const drop = new Set(patch.removeMembers ?? []);
      const next = { ...f, name: patch.name ?? f.name, members: [...new Set([...f.members, ...(patch.addMembers ?? [])])].filter((m) => !drop.has(m)) };
      state.focuses = state.focuses.map((x) => (x.id === id ? next : x));
      return next;
    }),
    remove: vi.fn(async (_ws: string, id: string) => { state.focuses = state.focuses.filter((x) => x.id !== id); }),
  },
};

/** A Focus holding the one worktree, active on this device. */
export function seedFocus() {
  fakeFocuses.reset([{ id: 'f1', name: 'Working on', members: ['local:/wt/FD-9'], createdAt: 't', lastActiveAt: 't' }]);
  localStorage.setItem('strado:active-focus-by-ws', JSON.stringify({ default: 'f1' }));
}
/** No Focus active on this device. */
export const noActiveFocus = () => localStorage.removeItem('strado:active-focus-by-ws');
/** Nothing open, with or without a Focus: its question also means the tree has loaded. */
export const home = () => screen.findByRole('heading', { name: 'What do you want to do?' });
