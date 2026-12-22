import { describe, expect, it } from 'vitest';
import { frontIsComplete, newSkillText, parseFront } from './frontmatter.js';

const front = (body: string) => parseFront(`---\n${body}\n---\ntext\n`);

describe('parseFront', () => {
  it.each([
    ['plain', 'description: does it', 'does it'],
    ['plain over two lines', 'description: does\n  it', 'does it'],
    ['on the next line', 'description:\n  does it', 'does it'],
    ['comment', 'description: a#b # c', 'a#b'],
    ['double quoted', 'description: "Use when: \\"x\\"\\n\\u00e9"', 'Use when: "x"\né'],
    ['single quoted', "description: 'it''s: fine'", "it's: fine"],
    ['quoted over two lines', 'description: "one\n  two"', 'one two'],
    ['folded', 'description: >\n  one\n  two\n\n  three\nother: x', 'one two\nthree'],
    ['folded, stripped', 'description: >-\n  one: a\n  two # b', 'one: a two # b'],
    ['literal', 'description: |\n  one\n    two\n', 'one\n  two'],
  ])('reads a %s description', (_n, body, want) => {
    expect(front(`name: x\n${body}`)).toMatchObject({ kind: 'ok', name: 'x', description: want });
    expect(front(`name: x\n${body}`).problem).toBeUndefined();
  });

  it('skips what it does not need', () => {
    const f = front('allowed-tools:\n  - Bash(git: *)\n- odd\nmetadata:\n  description: inner\n# note\ndescription: outer');
    expect(f).toMatchObject({ kind: 'ok', description: 'outer' });
  });

  it('keeps the text of an unquoted colon but says so', () => {
    expect(front('description: Use when: asked')).toMatchObject({ kind: 'loose', description: 'Use when: asked', problem: expect.stringContaining('colon') });
  });

  it.each([
    ['never closed quote', 'description: "abc'], ['list', 'description: [a, b]'], ['list below', 'description:\n  - a'], ['map', 'description:\n  a: b'],
    ['twice', 'description: a\ndescription: b'], ['reserved start', 'description: @a'], ['number', 'description: 12'], ['no key', 'just words'], ['tab', 'description: a\nmetadata:\n\tx: y'],
  ])('calls a %s broken', (_n, body) => {
    expect(front(body)).toMatchObject({ kind: 'broken', problem: expect.any(String) });
  });

  it('reports what is missing', () => {
    expect(parseFront('# hi')).toMatchObject({ kind: 'none', problem: expect.any(String) });
    expect(parseFront('---\nname: x\n')).toMatchObject({ kind: 'broken' });
    expect(front('name: x')).toMatchObject({ kind: 'ok', problem: expect.stringContaining('no description') });
    expect(parseFront('\uFEFF---\r\ndescription: a\r\n---\r\n')).toMatchObject({ kind: 'ok', bom: true, description: 'a' });
  });

  it('knows when the start of a file is enough', () => {
    expect(frontIsComplete('---\nname: x\n---\nbo')).toBe(true);
    expect(frontIsComplete('---\nname: x\n---')).toBe(false);
    expect(frontIsComplete('# no front')).toBe(true);
  });

  it('writes text it can read back', () => {
    const text = newSkillText('a-b', 'Use "when": it\'s # odd\n--- \\ é', 'Do it.');
    expect(parseFront(text)).toEqual({ kind: 'ok', bom: undefined, hidden: undefined, name: 'a-b', description: 'Use "when": it\'s # odd --- \\ é' });
  });
});
