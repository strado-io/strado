import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RepoAvatar, WorktreeCard } from './WorktreeCard';

describe('WorktreeCard', () => {
  it('one line: the name, the repo, then who is here and what is live; opens on click anywhere', () => {
    const onOpen = vi.fn();
    const { container } = render(
      <WorktreeCard repo={{ id: 'r1', name: 'Fleetx Dashboard' }} title="Clarify unexplained request" active={false} onOpen={onOpen} label="FD-1"
        agents={<span>●</span>} meta={<span>#3</span>} />,
    );
    expect(container.firstElementChild).toHaveClass('h-7');
    expect(container.firstElementChild).toHaveTextContent(/^Clarify unexplained requestFleetx Dashboard●#3$/);
    fireEvent.click(screen.getByRole('button', { name: 'FD-1' }));
    fireEvent.click(screen.getByText('Fleetx Dashboard'));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('no repo where the heading above names it; quiet at rest, bright when open, dim when unreachable', () => {
    const name = () => screen.getByText('feat/x');
    const { container, rerender } = render(<WorktreeCard title="feat/x" active={false} onOpen={() => {}} label="feat/x" />);
    expect(container.querySelector('[data-card-repo]')).toBeNull();
    expect(name()).toHaveClass('text-[13px]', 'text-zinc-400');
    rerender(<WorktreeCard title="feat/x" active onOpen={() => {}} label="feat/x" />);
    expect(name()).toHaveClass('text-zinc-100');
    rerender(<WorktreeCard title="feat/x" active={false} muted onOpen={() => {}} label="feat/x" />);
    expect(name()).toHaveClass('text-zinc-600');
  });

  it('tells assistive tech when an agent works or waits', () => {
    const { rerender } = render(<WorktreeCard title="x" active={false} onOpen={() => {}} label="x" agentState="working" />);
    expect(screen.getByRole('status', { name: 'agent working' })).toHaveClass('sr-only');
    rerender(<WorktreeCard title="x" active={false} onOpen={() => {}} label="x" agentState="waiting" />);
    expect(screen.getByRole('status', { name: 'agent waiting' })).toBeInTheDocument();
    rerender(<WorktreeCard title="x" active={false} onOpen={() => {}} label="x" />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('gives a repo a stable two-letter avatar coloured by its id', () => {
    const a = render(<RepoAvatar id="r1" name="Fleetx Dashboard" />).container.firstElementChild!;
    const b = render(<RepoAvatar id="r1" name="Fleetx Dashboard" />).container.firstElementChild!;
    const c = render(<RepoAvatar id="strado-website" name="strado" />).container.firstElementChild!;
    expect(a.textContent).toBe('FD');
    expect(c.textContent).toBe('ST');
    expect(a.className).toBe(b.className);
    expect(a.className).not.toBe(c.className);
  });

  it('the repo avatar is a tab-style tile: 20px, rounded 6px, tinted, an inset ring', () => {
    const tile = render(<RepoAvatar id="r1" name="Fleetx Dashboard" />).container.firstElementChild!;
    expect(tile).toHaveAttribute('data-testid', 'repo-tile');
    expect(tile).toHaveClass('h-5', 'w-5', 'rounded-[6px]', 'ring-1', 'ring-inset');
  });
});
