import { describe, expect, it } from 'vitest';
import { agentCardKey } from './AgentCard';

describe('agentCardKey: the box input\'s keys while an agent is selected', () => {
  const k = (key: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean } = {}, on = { mac: true, selected: false }) =>
    agentCardKey({ key, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift }, on);
  it('↵ send (queue), ⌘↵ steer, ⌃C interrupt, ⌘O open', () => {
    expect(k('Enter')).toBe('send');
    expect(k('Enter', { meta: true })).toBe('steer');
    expect(k('c', { ctrl: true })).toBe('interrupt');
    expect(k('o', { meta: true })).toBe('open');
  });
  it('off the Mac: Ctrl+C copies a selection and interrupts without one; Ctrl is the modifier', () => {
    const linux = { mac: false, selected: false };
    expect(k('c', { ctrl: true }, { mac: false, selected: true })).toBeNull();
    expect(k('c', { ctrl: true }, linux)).toBe('interrupt');
    expect(k('c', { ctrl: true }, { mac: true, selected: true })).toBe('interrupt');
    expect(k('Enter', { ctrl: true }, linux)).toBe('steer');
    expect(k('o', { ctrl: true }, linux)).toBe('open');
  });
  it('anything else is the box\'s own', () => {
    expect(k('Enter', { shift: true })).toBeNull();
    expect(k('c', { meta: true })).toBeNull();
    expect(k('a')).toBeNull();
  });
});
