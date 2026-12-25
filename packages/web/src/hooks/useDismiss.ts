import { useEffect, type RefObject } from 'react';

/** Escape closes. `capture` also keeps the key from what is behind (a dialog over another surface). */
export function useEscape(onClose: () => void, { enabled = true, capture = false } = {}): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (capture) e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, capture);
    return () => window.removeEventListener('keydown', onKey, capture);
  }, [onClose, enabled, capture]);
}

/** While `open`, a press outside `ref` closes. */
export function useOutsideClick(ref: RefObject<HTMLElement>, open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [ref, open, onClose]);
}
