import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { MergeRequest, Worktree } from '../../types';
import type { SessionChip } from '../../hooks/sessions';
import { WorktreeHoverCard, useHoverCard, type HoverCardMode } from './WorktreeHoverCard';
import { useRendererOverlay } from '../../contexts/RendererOverlay';

export type OpenWorktree = (w: Worktree, mode?: HoverCardMode | 'files', sessionId?: string) => void;

type Rects = { anchor: DOMRect; sidebarLeft?: number; sidebarRight?: number };

/**
 * One hover surface per row. The row's own icons (PR state, session avatars)
 * stay glanceable; everything readable — PR detail, the session list, changes,
 * run state — lives in a single card that opens on row hover and can be walked
 * into with the cursor.
 */
export function useRowHoverCard() {
  const hover = useHoverCard();
  const ref = useRef<HTMLDivElement | null>(null);
  const [rects, setRects] = useState<Rects | null>(null);

  useEffect(() => {
    if (!hover.open || !ref.current) { setRects(null); return; }
    const sidebar = ref.current.closest('aside')?.getBoundingClientRect();
    setRects({
      anchor: ref.current.getBoundingClientRect(),
      sidebarLeft: sidebar?.left,
      sidebarRight: sidebar?.right,
    });
  }, [hover.open]);

  return { ...hover, ref, rects };
}

/**
 * Lets controls rendered inside a row (its ⋯ menu, say) dismiss the row's hover
 * card. The card is a preview; once a control takes over — a menu, a modal —
 * it has to go, and a modal's backdrop means no pointer event will do it later.
 */
const RowHoverCardContext = createContext<{ close: () => void } | null>(null);

const noop = () => {};

export function useRowHoverCardDismiss(): () => void {
  const ctx = useContext(RowHoverCardContext);
  return ctx?.close ?? noop;
}

export type WorktreeRowItemProps = {
  worktree: Worktree;
  chips: SessionChip[];
  mr: MergeRequest | null | undefined;
  onOpen: OpenWorktree;
  onOpenMr?: (w: Worktree, mr: MergeRequest) => void;
  onOpenDiff?: (w: Worktree) => void;
  /** Open in the person's desktop editor; leave unset for a runner's worktree. */
  onOpenInEditor?: (w: Worktree) => void;
  editorLabel?: string;
  onSettings?: (w: Worktree) => void;
  /** The row markup itself — rendered inside the hover-tracked container. */
  children: React.ReactNode;
  className: string;
  runnerName?: string;
  /** Right-click on the row; the hover card closes first. */
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Given, the row draws itself as a glass card: resting cards are the pane
   * glass (solid pane fill, hairline edge, top highlight), the open one the
   * raised .glass-pill (like the active tab). */
  active?: boolean;
  /** Picked with ⌘-click, to act on several at once. */
  picked?: boolean;
  /** ⌘-click: picks the card instead of opening it. */
  onPick?: () => void;
  /** Makes the card draggable (worktreeDrag's dragSource); the hover card closes as it lifts. */
  drag?: { draggable: boolean; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void };
  /** Handlers of a drop target, and whether a drag is over it. */
  drop?: { over: boolean; props: Pick<React.HTMLAttributes<HTMLDivElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'> };
  /** An agent here is waiting on the person (marked by the card's amber agent ring, not its edge). */
  waiting?: boolean;
};

export function WorktreeRowItem({
  worktree, chips, mr, onOpen, onOpenMr, onOpenDiff, onOpenInEditor, editorLabel, onSettings, children, className, runnerName, onContextMenu, active, waiting, picked, onPick, drag, drop,
}: WorktreeRowItemProps) {
  // Theme colours only: the pane glass and the edge colour (--pane-edge) both
  // have light-theme values, so the card holds on every preset.
  const look = active === undefined ? ''
    : `rounded-xl border transition-colors ${active
      // The open card has to read at a glance: a clearly lighter sheet and edge (theme-aware via --pane-edge).
      ? 'glass-pill !border-[rgb(var(--pane-edge)/0.34)] !bg-[rgb(var(--pane-edge)/0.12)]'
      : 'glass pane-card hover:border-[rgb(var(--pane-edge)/0.12)]'} `;
  const hover = useRowHoverCard();
  const dismiss = useMemo(() => ({ close: hover.close }), [hover.close]);
  // The card floats over the hub, where a native Browser view would otherwise
  // paint straight over it; the hub parks that view while the card is up.
  useRendererOverlay(hover.open);
  return (
    <div ref={hover.ref} className={`${look}${picked || drop?.over ? 'ring-1 ring-sky-500/70 ' : ''}${className}`} data-picked={picked || undefined} data-active={active || undefined} data-waiting={waiting || undefined} {...hover.triggerProps}
      onClickCapture={onPick ? (e) => { if (e.metaKey || e.ctrlKey) { e.preventDefault(); e.stopPropagation(); hover.close(); onPick(); } } : undefined}
      {...drag} onDragStart={drag ? (e) => { hover.close(); drag.onDragStart(e); } : undefined} {...drop?.props}
      onContextMenu={onContextMenu ? (e) => { hover.close(); onContextMenu(e); } : undefined}>
      <RowHoverCardContext.Provider value={dismiss}>{children}</RowHoverCardContext.Provider>
      {hover.open && hover.rects && (
        <WorktreeHoverCard
          worktree={worktree}
          chips={chips}
          mr={mr ?? null}
          anchor={hover.rects.anchor}
          sidebarLeft={hover.rects.sidebarLeft}
          sidebarRight={hover.rects.sidebarRight}
          runnerName={runnerName}
          onOpenSession={(mode, sessionId) => { hover.close(); onOpen(worktree, mode, sessionId); }}
          onOpenMr={mr && onOpenMr ? () => { hover.close(); onOpenMr(worktree, mr); } : undefined}
          onOpenDiff={onOpenDiff ? () => { hover.close(); onOpenDiff(worktree); } : undefined}
          onOpenFiles={() => { hover.close(); onOpen(worktree, 'files', undefined); }}
          onOpenInEditor={onOpenInEditor ? () => { hover.close(); onOpenInEditor(worktree); } : undefined}
          editorLabel={editorLabel}
          onOpenShell={() => { hover.close(); onOpen(worktree, 'shell', undefined); }}
          onOpenSettings={onSettings ? () => { hover.close(); onSettings!(worktree); } : undefined}
          onClose={hover.close}
          {...hover.cardProps}
        />
      )}
    </div>
  );
}
