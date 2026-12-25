import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRows } from './WorkspaceRows';
import { dragRow, liftRow, list, ROW_H, stubRowRects, TOP, ws } from './workspaceRowsTestKit';

stubRowRects();

function renderRows(onReorder = vi.fn(), workspaces = list, disabled = false) {
  render(
    <table>
      <WorkspaceRows
        workspaces={workspaces}
        activeId="a"
        onReorder={onReorder}
        onDelete={vi.fn()}
        disabled={disabled}
      />
    </table>,
  );
  return onReorder;
}

const handleOf = (name: string) => screen.getByRole('button', { name: `Reorder ${name}` });

describe('WorkspaceRows', () => {
  it('lists every workspace with its id and the active marker', () => {
    renderRows();
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
  });

  it('reports the new order when a row is dragged down', () => {
    const onReorder = renderRows();
    dragRow(handleOf('A'), TOP + 2 * ROW_H + 30); // past row 2's midline
    expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a']);
  });

  it('reports the new order when a row is dragged up', () => {
    const onReorder = renderRows();
    dragRow(handleOf('C'), TOP + 5); // above row 0's midline
    expect(onReorder).toHaveBeenCalledWith(['c', 'a', 'b']);
  });

  it('says nothing when the row is dropped where it started', () => {
    const onReorder = renderRows();
    dragRow(handleOf('B'), TOP + ROW_H + 10);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('abandons the drag on Escape', () => {
    const onReorder = renderRows();
    const handle = handleOf('A');
    liftRow(handle, TOP + 2 * ROW_H + 30);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: TOP + 2 * ROW_H + 30 });
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('offers no handle when there is nothing to reorder', () => {
    renderRows(vi.fn(), [ws('a')]);
    expect(screen.queryByRole('button', { name: /^Reorder/ })).toBeNull();
  });

  it('does not start a drag when disabled', () => {
    const onReorder = renderRows(vi.fn(), list, true);
    dragRow(handleOf('A'), TOP + 2 * ROW_H + 30);
    expect(onReorder).not.toHaveBeenCalled();
  });
});
