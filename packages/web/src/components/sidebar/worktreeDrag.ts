// Dragging worktree cards in the sidebar: onto a Focus to put them in it, onto
// another loose card to start a Focus with both, out of a Focus to take them
// out of it. A drop target can't read the data while the drag is over it, so
// what is being dragged is kept here too.
import { useState } from 'react';

/** Its own type, so a card dropped on a terminal or a text box types nothing. */
export const WORKTREE_DRAG = 'application/x-strado-worktrees';
export type WorktreeDrag = { wsId: string; pinIds: string[]; fromFocus: string | null };

let current: WorktreeDrag | null = null;
export const currentDrag = () => current;

export function dragSource(drag: () => WorktreeDrag) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      current = drag();
      e.dataTransfer.setData(WORKTREE_DRAG, JSON.stringify(current.pinIds));
      e.dataTransfer.effectAllowed = 'copyMove';
    },
    onDragEnd: () => { current = null; },
  };
}

/** A place cards can be dropped. `accepts` says whether this drag means anything here. */
export function useDropTarget(accepts: (d: WorktreeDrag) => boolean, onDrop: (d: WorktreeDrag, copy: boolean) => void) {
  const [over, setOver] = useState(false);
  const wanted = () => (current && accepts(current) ? current : null);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!wanted()) return;
        e.preventDefault();
        e.stopPropagation(); // the innermost target takes it
        e.dataTransfer.dropEffect = e.altKey ? 'copy' : 'move';
        if (!over) setOver(true);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        const d = wanted();
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        current = null;
        onDrop(d, e.altKey);
      },
    },
  };
}
