import { act, render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChangedFiles } from './ChangedFiles';
import type { MergeRequestChange } from '../types';

const diff = (p: string) => `--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-old\n+new\n`;
const files: MergeRequestChange[] = ['src/a.ts', 'src/b.ts', 'src/c.ts'].map((path) => ({ path, status: 'M', diff: diff(path) }));

const row = (path: string) => document.querySelector(`[data-mr-file="${path}"]`)!;
const isSelected = (path: string) => row(path).className.includes('bg-zinc-800');

describe('ChangedFiles keyboard navigation', () => {
  it('↑/↓ walk the MR file list and stop at the ends', () => {
    const onSelectFile = vi.fn();
    render(<ChangedFiles files={files} providerName="GitLab" onOpenExternal={() => {}} onSelectFile={onSelectFile} />);
    expect(isSelected('src/a.ts')).toBe(true);

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(isSelected('src/b.ts')).toBe(true);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // already at the bottom
    expect(isSelected('src/c.ts')).toBe(true);
    expect(onSelectFile).toHaveBeenLastCalledWith(files[2]);

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    fireEvent.keyDown(window, { key: 'ArrowUp' }); // already at the top
    expect(isSelected('src/a.ts')).toBe(true);
  });

  it('leaves arrow keys alone while typing a comment', () => {
    render(
      <>
        <textarea aria-label="comment" />
        <ChangedFiles files={files} providerName="GitLab" onOpenExternal={() => {}} />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('comment'), { key: 'ArrowDown' });
    expect(isSelected('src/a.ts')).toBe(true);
  });
});

describe('ChangedFiles file header', () => {
  it('counts changed lines that themselves start with ++ or --', () => {
    const patch = '@@ -1,2 +1,2 @@\n--- drop old index\n----\n+++count;\n';
    render(<ChangedFiles files={[{ path: 'q.sql', status: 'M', diff: patch }]} providerName="GitHub" onOpenExternal={() => {}} />);
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.getByText('−2')).toBeInTheDocument();
  });

  it('says so when the path could not be copied', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    try {
      render(<ChangedFiles files={files} providerName="GitHub" onOpenExternal={() => {}} />);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy file path' })); });
      expect(screen.getByRole('button', { name: 'Copy file path' })).toHaveTextContent("Couldn't copy");
    } finally { vi.unstubAllGlobals(); }
  });
});
