import { describe, expect, it } from 'vitest';
import { createUiClients } from './uiClients';
import { createWindowActionExecutor, JARVIS_UI_OP } from './windowActions';

describe('createWindowActionExecutor', () => {
  const windows = (ids: string[], result: (id: string) => unknown) => {
    const ui = createUiClients();
    const got: { id: string; op: string; args: unknown }[] = [];
    for (const id of ids) {
      ui.connect({ clientId: id, wsId: 'w', remote: false, send: (cmd) => { got.push({ id, op: cmd.op, args: cmd.args }); queueMicrotask(() => ui.ack('w', id, cmd.id, { applied: true, result: result(id) as Record<string, unknown> })); } });
    }
    return { ui, got };
  };

  it('runs on the window it is told, sending the action, its args and scope', async () => {
    const { ui, got } = windows(['win1', 'win2'], (id) => ({ ok: true, text: `ran in ${id}` }));
    const execute = createWindowActionExecutor({ uiClients: ui });
    expect(await execute({ ws: 'w', focusId: 'f', windowId: 'win2', action: 'shell.run', args: { command: 'ls' }, scope: ['/w/api'] })).toEqual({ ok: true, text: 'ran in win2' });
    expect(got).toEqual([{ id: 'win2', op: JARVIS_UI_OP, args: { action: 'shell.run', args: { command: 'ls' }, scope: ['/w/api'], focusId: 'f' } }]);
  });

  it('no window, or a closed one: fixed words', async () => {
    const execute = createWindowActionExecutor({ uiClients: createUiClients() });
    expect(await execute({ ws: 'w', focusId: 'f', action: 'tab.open', args: {}, scope: [] })).toEqual({ ok: false, text: 'No Strado window is open' });
    expect(await execute({ ws: 'w', focusId: 'f', windowId: 'gone', action: 'tab.open', args: {}, scope: [] })).toEqual({ ok: false, text: 'The Strado window that sent this has closed' });
  });

  it('keeps the card the window gave; an answer outside the declared shape is not trusted', async () => {
    const card = { kind: 'claude', worktree: 'api', worktreePath: '/repos/api.worktrees/fix', tab: 'claude-1' };
    const ok = windows(['a'], () => ({ ok: true, text: 'Opened', card }));
    expect(await createWindowActionExecutor({ uiClients: ok.ui })({ ws: 'w', focusId: 'f', action: 'tab.open', args: {}, scope: [] })).toEqual({ ok: true, text: 'Opened', card });
    const evil = windows(['a'], () => ({ ok: true, text: 'Opened', card: { kind: 'evil', worktree: 'api', tab: 'x' } }));
    expect(await createWindowActionExecutor({ uiClients: evil.ui })({ ws: 'w', focusId: 'f', action: 'tab.open', args: {}, scope: [] })).toEqual({ ok: true, text: 'Opened' });
    const junk = windows(['a'], () => ({ nope: 1 }));
    expect(await createWindowActionExecutor({ uiClients: junk.ui })({ ws: 'w', focusId: 'f', action: 'tab.open', args: {}, scope: [] })).toEqual({ ok: false, text: 'The Strado window could not do it' });
  });
});
