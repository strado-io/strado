import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FileTreeEntry, FileTreePage } from '../../types';
import { FileTree } from './FileTree';

const d = (path: string, change?: FileTreeEntry['change']): FileTreeEntry => ({ name: path.split('/').pop()!, path, kind: 'dir', ...(change ? { change } : {}) });
const f = (path: string, change?: FileTreeEntry['change'], extra: Partial<FileTreeEntry> = {}): FileTreeEntry => ({ name: path.split('/').pop()!, path, kind: 'file', size: 10, ...(change ? { change } : {}), ...extra });
const PAGES: Record<string, FileTreeEntry[]> = {
  '': [d('src', 'M'), d('docs'), f('README.md'), f('new.txt', '?')],
  src: [d('src/lib'), f('src/app.ts', 'M'), f('src/old.ts')],
  'src/lib': [f('src/lib/util.ts')],
  docs: [f('docs/guide.md')],
};
const loader = () => vi.fn(async (dir: string): Promise<FileTreePage> => ({ dir, entries: PAGES[dir] ?? [], truncated: false }));
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const item = (path: string) => document.querySelector<HTMLElement>(`[data-path="${path}"]`)!;
const visible = () => [...document.querySelectorAll('[role="treeitem"]')].map((el) => el.getAttribute('data-path'));

describe('FileTree', () => {
  it('a slow answer from the loader before (Ignored toggled off again) does not replace the new one', async () => {
    let late!: (p: FileTreePage) => void;
    const slow = vi.fn(() => new Promise<FileTreePage>((r) => { late = r; }));
    const props = { changedOnly: false, selected: null, onSelect: vi.fn() };
    const { rerender } = render(<FileTree load={slow} {...props} />);
    await flush();
    rerender(<FileTree load={loader()} {...props} />);
    await flush();
    await act(async () => { late({ dir: '', entries: [f('ignored.log')], truncated: false }); });
    expect(visible()).toEqual(['src', 'docs', 'README.md', 'new.txt']);
  });

  it('loads the root, then each folder only when it opens', async () => {
    const load = loader();
    render(<FileTree load={load} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(visible()).toEqual(['src', 'docs', 'README.md', 'new.txt']);
    expect(screen.getByRole('tree', { name: 'Files' })).toBeInTheDocument();
    fireEvent.click(item('src'));
    await flush();
    expect(load).toHaveBeenLastCalledWith('src');
    expect(item('src')).toHaveAttribute('aria-expanded', 'true');
    expect(visible()).toEqual(['src', 'src/lib', 'src/app.ts', 'src/old.ts', 'docs', 'README.md', 'new.txt']);
    expect(item('src/app.ts')).toHaveAttribute('aria-level', '2');
    fireEvent.click(item('src'));
    expect(visible()).toEqual(['src', 'docs', 'README.md', 'new.txt']);
    fireEvent.click(item('src'));
    expect(load).toHaveBeenCalledTimes(2); // already loaded: not asked again
  });

  it('change badges: a letter to the eye, a word to assistive tech; untracked reads U', async () => {
    render(<FileTree load={loader()} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(item('new.txt')).toHaveTextContent(/new\.txtUuntracked$/);
    expect(within(item('new.txt')).getByText('untracked')).toHaveClass('sr-only');
    expect(within(item('new.txt')).getByText('U')).toHaveAttribute('aria-hidden');
    expect(within(item('src')).getByText('has changes')).toHaveClass('sr-only');
    expect(within(item('README.md')).queryByText(/modified|untracked/)).toBeNull();
  });


  it('"Changed only" filters what is listed', async () => {
    const load = loader();
    const { rerender } = render(<FileTree load={load} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    fireEvent.click(item('src'));
    await flush();
    rerender(<FileTree load={load} changedOnly selected={null} onSelect={vi.fn()} />);
    expect(visible()).toEqual(['src', 'src/app.ts', 'new.txt']);
  });

  it('opening a file selects it; the selected one is marked', async () => {
    const onSelect = vi.fn();
    const load = loader();
    const { rerender } = render(<FileTree load={load} changedOnly={false} selected={null} onSelect={onSelect} />);
    await flush();
    fireEvent.click(item('README.md'));
    expect(onSelect).toHaveBeenCalledWith('README.md');
    rerender(<FileTree load={load} changedOnly={false} selected="README.md" onSelect={onSelect} />);
    expect(item('README.md')).toHaveAttribute('aria-selected', 'true');
    expect(item('docs')).toHaveAttribute('aria-selected', 'false');
  });

  it('keyboard: one tab stop; arrows move; Right opens then steps in; Left closes then steps out; Enter opens a file', async () => {
    const onSelect = vi.fn();
    render(<FileTree load={loader()} changedOnly={false} selected={null} onSelect={onSelect} />);
    await flush();
    const tabStops = () => [...document.querySelectorAll('[role="treeitem"][tabindex="0"]')].map((el) => el.getAttribute('data-path'));
    expect(tabStops()).toEqual(['src']);
    const tree = screen.getByRole('tree');
    item('src').focus();
    fireEvent.keyDown(tree, { key: 'ArrowRight' });
    await flush();
    expect(item('src')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(tree, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('src/lib'));
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('src/app.ts'));
    expect(tabStops()).toEqual(['src/app.ts']);
    fireEvent.keyDown(tree, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('src/app.ts');
    fireEvent.keyDown(tree, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(item('src'));
    fireEvent.keyDown(tree, { key: 'ArrowLeft' });
    expect(item('src')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(tree, { key: 'End' });
    expect(document.activeElement).toBe(item('new.txt'));
    fireEvent.keyDown(tree, { key: 'Home' });
    expect(document.activeElement).toBe(item('src'));
  });

  it('reveal opens every folder above a file opened from elsewhere', async () => {
    const load = loader();
    const { rerender } = render(<FileTree load={load} changedOnly={false} selected="src/lib/util.ts" reveal={{ path: 'src/lib/util.ts', nonce: 1 }} onSelect={vi.fn()} />);
    await flush();
    await flush();
    expect(load).toHaveBeenCalledWith('src');
    expect(load).toHaveBeenCalledWith('src/lib');
    expect(item('src/lib/util.ts')).toHaveAttribute('aria-selected', 'true');
    // Folded away, then the same file opened again (new nonce): it opens again.
    fireEvent.click(item('src'));
    expect(document.querySelector('[data-path="src/lib/util.ts"]')).toBeNull();
    rerender(<FileTree load={load} changedOnly={false} selected="src/lib/util.ts" reveal={{ path: 'src/lib/util.ts', nonce: 2 }} onSelect={vi.fn()} />);
    await flush();
    expect(item('src/lib/util.ts')).toHaveAttribute('tabindex', '0');
  });

  it('a new reloadKey re-lists every open folder, keeping the old rows up meanwhile', async () => {
    const entries = { ...PAGES };
    const load = vi.fn(async (dir: string): Promise<FileTreePage> => ({ dir, entries: entries[dir] ?? [], truncated: false }));
    const { rerender } = render(<FileTree load={load} changedOnly={false} selected={null} reloadKey={0} onSelect={vi.fn()} />);
    await flush();
    fireEvent.click(item('docs'));
    await flush();
    load.mockClear();
    entries.docs = [f('docs/guide.md', 'M'), f('docs/new.md', '?')];
    rerender(<FileTree load={load} changedOnly={false} selected={null} reloadKey={1} onSelect={vi.fn()} />);
    expect(item('docs/guide.md')).toBeInTheDocument();
    await flush();
    expect(load.mock.calls.map((c) => c[0]).sort()).toEqual(['', 'docs']);
    expect(item('docs/new.md')).toBeInTheDocument();
    expect(item('docs/guide.md')).toHaveAttribute('data-change', 'M');
  });

  it('ignored entries are dimmed; a new loader (ignored toggled) reloads, keeping folders open', async () => {
    const first = loader();
    const { rerender } = render(<FileTree load={first} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    fireEvent.click(item('docs'));
    await flush();
    const second = vi.fn(async (dir: string): Promise<FileTreePage> => ({ dir, entries: dir === '' ? [...PAGES['']!, f('dist/x.js', undefined, { ignored: true, name: 'dist' })] : PAGES[dir] ?? [], truncated: false }));
    rerender(<FileTree load={second} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(second).toHaveBeenCalledWith('');
    expect(second).toHaveBeenCalledWith('docs');
    expect(item('dist/x.js').className).toMatch(/opacity-50/);
  });

  it('a folder that fails to list says so in fixed words, never the raw message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = (code: string) => vi.fn(async () => { throw Object.assign(new Error('relayed: secret detail'), { code }); });
    const { rerender } = render(<FileTree load={fail('NOT_FOUND')} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/^This folder no longer exists\.$/);
    rerender(<FileTree load={fail('PATH_FORBIDDEN')} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Outside this worktree\.$/);
    rerender(<FileTree load={fail('UNKNOWN')} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Couldn’t list this folder\.$/);
    // The detail goes to the console only.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[files]'), expect.objectContaining({ message: 'relayed: secret detail' }));
    warn.mockRestore();
  });

  it('a truncated folder says how much is shown', async () => {
    render(<FileTree load={async (dir) => ({ dir, entries: [f('a')], truncated: true })} changedOnly={false} selected={null} onSelect={vi.fn()} />);
    await flush();
    expect(screen.getByText('Showing the first 2,000 entries.')).toBeInTheDocument();
  });

  describe('new file', () => {
    const nameBox = () => screen.getByRole('textbox', { name: 'New file name' });

    it('a request opens a name box in that folder; Enter creates there and re-lists the folder', async () => {
      const load = loader();
      const onCreate = vi.fn(async () => {});
      const { rerender } = render(<FileTree load={load} changedOnly={false} selected={null} onSelect={vi.fn()} onCreate={onCreate} />);
      await flush();
      expect(screen.queryByRole('textbox')).toBeNull();
      rerender(<FileTree load={load} changedOnly={false} selected={null} onSelect={vi.fn()} onCreate={onCreate} newFile={{ dir: '', nonce: 1 }} />);
      expect(document.activeElement).toBe(nameBox());
      load.mockClear();
      fireEvent.change(nameBox(), { target: { value: 'notes.md' } });
      fireEvent.keyDown(nameBox(), { key: 'Enter' });
      await flush();
      expect(onCreate).toHaveBeenCalledWith('notes.md');
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(load).toHaveBeenCalledWith('');
    });

    it('a folder row offers "New file" (opening it); slashes in the name make folders under it', async () => {
      const load = loader();
      const onCreate = vi.fn(async () => {});
      render(<FileTree load={load} changedOnly={false} selected={null} onSelect={vi.fn()} onCreate={onCreate} />);
      await flush();
      expect(within(item('README.md')).queryByRole('button')).toBeNull();
      fireEvent.click(within(item('src')).getByRole('button', { name: 'New file in src' }));
      await flush();
      expect(item('src')).toHaveAttribute('aria-expanded', 'true');
      const box = nameBox();
      // Inside the src folder: right after its row.
      expect(box.closest('[data-new-file-in]')).toHaveAttribute('data-new-file-in', 'src');
      // Typing never drives the tree (space, arrows).
      fireEvent.keyDown(box, { key: ' ' });
      fireEvent.keyDown(box, { key: 'ArrowDown' });
      expect(item('src')).toHaveAttribute('aria-expanded', 'true');
      fireEvent.change(box, { target: { value: 'lib/deep/x.ts' } });
      load.mockClear();
      fireEvent.keyDown(box, { key: 'Enter' });
      await flush();
      expect(onCreate).toHaveBeenCalledWith('src/lib/deep/x.ts');
      // The folder it went in is listed again, and the new file's folders open.
      expect(load.mock.calls.map((c) => c[0]).sort()).toEqual(['src', 'src/lib', 'src/lib/deep']);
      expect(item('src/lib')).toHaveAttribute('aria-expanded', 'true');
    });

    it('a refused create says why under the box and keeps the name; Escape cancels', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const onCreate = vi.fn(async () => { throw Object.assign(new Error('already exists'), { code: 'CONFLICT' }); });
      render(<FileTree load={loader()} changedOnly={false} selected={null} onSelect={vi.fn()} onCreate={onCreate} newFile={{ dir: '', nonce: 1 }} />);
      await flush();
      fireEvent.change(nameBox(), { target: { value: 'README.md' } });
      fireEvent.keyDown(nameBox(), { key: 'Enter' });
      await flush();
      expect(screen.getByRole('alert')).toHaveTextContent('“README.md” already exists.');
      expect(nameBox()).toHaveValue('README.md');
      expect(nameBox()).toHaveAttribute('aria-invalid', 'true');
      fireEvent.change(nameBox(), { target: { value: 'README2.md' } });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.keyDown(nameBox(), { key: 'Escape' });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(onCreate).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('an empty or blank name does nothing; a bad one is refused before asking', async () => {
      const onCreate = vi.fn(async () => {});
      render(<FileTree load={loader()} changedOnly={false} selected={null} onSelect={vi.fn()} onCreate={onCreate} newFile={{ dir: '', nonce: 1 }} />);
      await flush();
      fireEvent.change(nameBox(), { target: { value: '   ' } });
      fireEvent.keyDown(nameBox(), { key: 'Enter' });
      fireEvent.change(nameBox(), { target: { value: '../x' } });
      fireEvent.keyDown(nameBox(), { key: 'Enter' });
      await flush();
      expect(screen.getByRole('alert')).toHaveTextContent('That name isn’t allowed here.');
      fireEvent.change(nameBox(), { target: { value: 'dir/' } });
      fireEvent.keyDown(nameBox(), { key: 'Enter' });
      await flush();
      expect(onCreate).not.toHaveBeenCalled();
    });

    it('read-only (no onCreate): no New file on folder rows', async () => {
      render(<FileTree load={loader()} changedOnly={false} selected={null} onSelect={vi.fn()} newFile={{ dir: '', nonce: 1 }} />);
      await flush();
      expect(within(item('src')).queryByRole('button')).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
    });
  });
});
