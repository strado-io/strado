import { RunningServers } from '../RunningServers';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SidebarNav } from './SidebarNav';
import { FocusList } from './FocusList';
import { SidebarToggleButton } from '../SidebarToggle';

vi.mock('../../api', () => ({ api: { usage: { accounts: async () => [] } } }));

describe('sidebar chrome', () => {
  it('focus rows are just the name: no number on repeat names, no date', () => {
    const f = (id: string, name: string, at: string) => ({ id, name, members: [], createdAt: at, lastActiveAt: at });
    render(<FocusList focuses={[f('a', 'asdf', '2026-03-01'), f('b', 'asdf', '2026-03-02'), f('c', 'other', '2026-03-03')]}
      activeId="c" menuFor={() => []} onOpen={vi.fn()} onRename={vi.fn()}>
      {() => null}
    </FocusList>);
    const rows = screen.getAllByRole('button', { name: 'Switch to asdf' });
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.textContent).toBe('asdf');
      expect(r.querySelector('.font-mono')).toBeNull();
    }
    expect(screen.getByRole('heading', { name: 'other' }).parentElement!.querySelector('.font-mono')).toBeNull();
  });

  it('bottom nav: what is running sits right after Usage, before Settings', () => {
    render(<SidebarNav wsId="default" selected={null} onSelect={vi.fn()} onOpenSettings={vi.fn()} running={<button type="button">2 running</button>} />);
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names).toEqual(['Code reviews', 'Usage', '2 running', 'Open settings']);
  });

  it('bottom bar: running is an icon and a count; its list floats above it like a tooltip, arrow on the icon', () => {
    const w = { path: '/r/a', branch: 'a', meta: {}, process: { status: 'running', port: 3002 } } as unknown as import('../../types').Worktree;
    render(<RunningServers worktrees={[w]} onOpen={vi.fn()} onStop={vi.fn()} onKillExternal={vi.fn()} placement="up" />);
    const chip = screen.getByRole('button', { name: 'Running dev servers' });
    expect(chip).toHaveTextContent(/^1$/);
    expect(chip.querySelector('svg')).not.toBeNull();
    fireEvent.click(chip);
    const arrow = screen.getByTestId('running-arrow');
    const pop = arrow.parentElement!;
    // Portalled to the body (fixed at the chip), so the panes can't cover it.
    expect(pop.parentElement).toBe(document.body);
    expect(pop.className.split(/\s+/)).toEqual(expect.arrayContaining(['menu-solid', 'fixed', 'w-max']));
    expect(pop).toHaveTextContent('a');
    expect(pop).toHaveTextContent(':3002');
  });

  it('expanding or folding a Focus never moves its row: same classes either way; only the panel, below, grows and shrinks', () => {
    const f = (id: string, name: string, at: string) => ({ id, name, members: [], createdAt: at, lastActiveAt: at });
    sessionStorage.setItem('strado:focus-expanded', JSON.stringify(['a']));
    render(<FocusList focuses={[f('a', 'Open one', '2026-03-01'), f('b', 'Other', '2026-03-02')]} activeId="a" menuFor={() => []} onOpen={vi.fn()} onRename={vi.fn()}>
      {() => <div data-testid="cards">cards</div>}
    </FocusList>);
    const items = () => [...document.querySelectorAll<HTMLElement>('[data-focus-item]')];
    const shape = () => items().map((el) => [el.className, el.firstElementChild!.className]);
    const before = shape();
    // No margins on an item: spacing is the list's gap, the same folded or not.
    for (const [cls] of before) expect(cls).not.toMatch(/(^|\s)-?m[tby]?-/);
    // The panel carries the gaps, inside the clip that grows (grid rows, .focus-panel),
    // so it can shut all the way to 0 with no padding left to snap away.
    const gaps = screen.getByTestId('focus-group').parentElement!;
    const clip = gaps.parentElement!;
    const panel = clip.parentElement!;
    expect(panel.className).toBe('focus-panel');
    expect(panel).toHaveAttribute('data-open');
    expect(clip.className.split(/\s+/)).toEqual(expect.arrayContaining(['min-h-0', 'overflow-hidden']));
    expect(clip.className).not.toMatch(/\bp[tby]-/);
    expect(gaps.className.split(/\s+/)).toContain('pt-0.5');

    fireEvent.click(screen.getByRole('button', { name: 'Fold Open one' }));
    expect(screen.queryByTestId('focus-group')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Other' }));
    expect(shape()).toEqual(before);
  });

  it('a panel grows in only when just toggled open, and nothing moves with reduced motion', () => {
    const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');
    // One that reappears with the app (back from Settings) doesn't grow in.
    expect(css).toMatch(/@starting-style \{[^@]*\.focus-panel\[data-open\]\[data-enter\] \{ grid-template-rows: 0fr; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.focus-panel, \.focus-panel > \* > \* \{ transition: none; \} \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s+\.surface-pop[^}]*\{ transition: none; \}/);
  });

  it('the collapse button is an icon, named for what it does', () => {
    render(<SidebarToggleButton open onClick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toHaveTextContent(/^$/);
  });
});
