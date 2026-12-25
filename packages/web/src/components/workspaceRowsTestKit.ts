import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Workspace } from '../types';

export const ws = (id: string): Workspace => ({
  id, name: id.toUpperCase(), color: '#334455', icon: id[0]!,
  defaultPortBase: 8080, logDir: null,
});
export const list = [ws('a'), ws('b'), ws('c')];

export const ROW_H = 40;
export const TOP = 100;

/** jsdom has no layout: every rect is zero. Give each row the geometry its
 * data-index implies, which is what the drag measures. */
export function stubRowRects() {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const i = Number(this.dataset.index ?? 0);
      return { top: TOP + i * ROW_H, height: ROW_H, bottom: TOP + (i + 1) * ROW_H,
        left: 0, right: 200, width: 200, x: 0, y: TOP + i * ROW_H, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });
}

/** Grab a row by its handle and carry it to clientY, without letting go. */
export function liftRow(handle: HTMLElement, toY: number) {
  handle.setPointerCapture = vi.fn();
  fireEvent.pointerDown(handle, { pointerId: 1, clientY: TOP + ROW_H / 2 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientY: toY });
}
export function dragRow(handle: HTMLElement, toY: number) {
  liftRow(handle, toY);
  fireEvent.pointerUp(handle, { pointerId: 1, clientY: toY });
}
