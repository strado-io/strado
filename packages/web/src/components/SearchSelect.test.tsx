import { useEffect } from 'react';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchSelect } from './SearchSelect';

function Dialog({ onEscape, children }: { onEscape: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEscape(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onEscape]);
  return <>{children}</>;
}

describe('SearchSelect', () => {
  it('Enter never submits the form around it, even with no match', () => {
    const onSelect = vi.fn();
    render(<SearchSelect value="main" options={['main', 'dev']} onSelect={onSelect} ariaLabel="Source branch" />);
    fireEvent.click(screen.getByRole('button', { name: 'Source branch' }));
    const search = screen.getByRole('textbox', { name: 'Source branch search' });
    fireEvent.change(search, { target: { value: 'nope' } });
    // jsdom doesn't submit on Enter; a browser does unless the key is prevented.
    const enter = createEvent.keyDown(search, { key: 'Enter' });
    fireEvent(search, enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'de' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('dev');
  });

  it.each([true, false])('Escape closes the list, not the dialog around it (searchable: %s)', (searchable) => {
    const onEscape = vi.fn();
    render(<Dialog onEscape={onEscape}><SearchSelect value="a" options={['a', 'b']} onSelect={vi.fn()} ariaLabel="Where" searchable={searchable} /></Dialog>);
    const toggle = screen.getByRole('button', { name: 'Where' });
    fireEvent.click(toggle);
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'b' })).toBeNull();
    expect(onEscape).not.toHaveBeenCalled();
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});
