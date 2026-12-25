import { describe, expect, it } from 'vitest';
import { draftOf, draftProblem, emptyDraft, field, readPasted, settingsOf, splitCommand, words, type Pasted } from './mcpDraft';

const pasted = (v: unknown) => (readPasted(typeof v === 'string' ? v : JSON.stringify(v)) as Pasted[]).map((p) => ({ name: p.name, left: p.left, settings: settingsOf({ ...emptyDraft([]), ...p.draft }) }));

describe('settingsOf', () => {
  it('keeps what wasn’t touched, by where it was', () => {
    const d = draftOf('x', { kind: 'local', command: { text: 'npx' }, args: [{ text: '-y' }, { text: '--token=••••', hidden: true }, { text: 'last' }], env: [{ name: 'K' }, { name: 'T', from: 'TOKEN' }] });
    d.args.splice(0, 1);
    d.args[1] = { ...d.args[1]!, text: 'new' };
    d.env[0]!.name = 'K2';
    expect(settingsOf(d)).toEqual({ kind: 'local', command: { keep: 'command' }, args: [{ keep: '1' }, { text: 'new' }], env: [{ name: 'K2', value: { keep: 'K' } }, { name: 'T', value: { keep: 'T' } }] });
  });
  it('never sends the dots of a hidden value', () => {
    const d = draftOf('x', { kind: 'remote', transport: 'sse', url: { text: 'https://x.dev/?k=••••', hidden: true }, headers: [{ name: 'A' }] });
    expect(JSON.stringify(settingsOf(d))).not.toContain('•');
    expect(settingsOf(d)).toMatchObject({ transport: 'sse', url: { keep: 'url' } });
  });
});

describe('splitCommand', () => {
  it('takes a pasted command line apart', () => {
    expect(words(`npx -y "a b" --x='c d' e\\f`)).toEqual(['npx', '-y', 'a b', '--x=c d', 'e\\f']);
    const d = splitCommand({ ...emptyDraft([]), command: field('npx -y docs') });
    expect([d.command.text, d.args.map((a) => a.text)]).toEqual(['npx', ['-y', 'docs']]);
    const path = { ...emptyDraft([]), command: field('/Applications/My App/run') };
    expect(splitCommand(path)).toBe(path);
  });
});

describe('readPasted', () => {
  const docs = { command: 'npx', args: ['-y', 'docs'], env: { K: 'v' } };
  const want = { kind: 'local', command: { text: 'npx' }, args: [{ text: '-y' }, { text: 'docs' }], env: [{ name: 'K', value: { text: 'v' } }] };
  it.each([[{ mcpServers: { docs } }], [{ servers: { docs } }], [{ docs }], ['"docs": {"command":"npx","args":["-y","docs"],"env":{"K":"v"}},'], ['"mcpServers": {"docs": {"command":"npx","args":["-y","docs"],"env":{"K":"v"}}}'],
    [{ mcp: { docs: { type: 'local', command: ['npx', '-y', 'docs'], environment: { K: 'v' } } } }], [{ mcp: { servers: { docs: { type: 'local', command: ['npx', '-y', 'docs'], environment: { K: 'v' } } } } }]])('reads %j', (v) => {
    expect(pasted(v)).toEqual([{ name: 'docs', left: [], settings: want }]);
  });
  it('reads one entry by itself, remote ones, and other ways to name a variable', () => {
    expect(pasted({ url: 'https://x.dev', headers: { A: 'Bearer {env:T}', B: '${env:U}' }, timeout: 5 })).toEqual([{ name: '', left: ['timeout'], settings: { kind: 'remote', transport: 'http', url: { text: 'https://x.dev' }, headers: [{ name: 'A', value: { text: 'Bearer ${T}' } }, { name: 'B', value: { text: '${U}' } }] } }]);
    expect(pasted({ mcpServers: { a: { type: 'sse', url: 'https://x.dev' }, b: docs } }).map((p) => p.name)).toEqual(['a', 'b']);
  });
  it.each(['{', '[]', '{"a":1}', 'key-invented-secret', '{"mcpServers":{}}'])('says what is wrong with %j, without repeating it', (t) => {
    const r = readPasted(t);
    expect(typeof r).toBe('string');
    expect(r).not.toContain('invented');
  });
});

it('draftProblem stops a saved secret from being dropped by clearing its name', () => {
  const d = draftOf('x', { kind: 'local', command: { text: 'npx' }, args: [], env: [{ name: 'API_KEY' }] });
  expect(draftProblem(d, [], false)).toBeNull();
  d.env[0]!.name = '';
  expect(draftProblem(d, [], false)).toBe('a variable has a value but no name');
});

it('draftProblem says what is missing', () => {
  const d = emptyDraft(['claude']);
  expect(draftProblem(d, [], true)).toMatch(/name/);
  expect(draftProblem({ ...d, name: 'a b' }, [], true)).toMatch(/letters/);
  expect(draftProblem({ ...d, name: 'a' }, ['a'], true)).toMatch(/already/);
  expect(draftProblem({ ...d, name: 'a' }, [], true)).toMatch(/command/);
  expect(draftProblem({ ...d, name: 'a', kind: 'remote', url: field('x.dev') }, [], true)).toMatch(/https/);
  expect(draftProblem({ ...d, name: 'a', command: field('x'), agents: [] }, [], true)).toMatch(/agent/);
  expect(draftProblem({ ...d, name: 'a', command: field('x') }, [], true)).toBeNull();
});
