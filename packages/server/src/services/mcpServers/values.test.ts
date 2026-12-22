import { describe, expect, it } from 'vitest';
import { MASK, readVal, Refusal, sameVal, showArgs, showSpec, showText, showUrl, writeVal } from './values.js';
import { decode, encode } from './agents.js';

describe('references', () => {
  const ref = readVal('claude', 'Bearer ${TOKEN}', 'value');
  it('is written the way each agent reads it', () => {
    expect(writeVal('claude', ref, 'value')).toBe('Bearer ${TOKEN}');
    expect(writeVal('opencode', ref, 'value')).toBe('Bearer {env:TOKEN}');
    expect(writeVal('pi', ref, 'value')).toBe('Bearer ${TOKEN}');
    expect(encode('codex', { kind: 'remote', transport: 'http', url: ['https://x.dev'], headers: { Authorization: ref, 'X-A': [{ env: 'A' }], 'X-B': ['b'] } }))
      .toEqual({ url: 'https://x.dev', bearer_token_env_var: 'TOKEN', env_http_headers: { 'X-A': 'A' }, http_headers: { 'X-B': 'b' } });
    expect(encode('codex', { kind: 'local', command: ['x'], args: [], env: { A: [{ env: 'A' }], B: ['b'] } })).toEqual({ command: 'x', env_vars: ['A'], env: { B: 'b' } });
  });
  it('is refused where the agent has no way to say it', () => {
    expect(() => writeVal('pi', ref, 'text')).toThrow(Refusal);
    expect(() => writeVal('codex', ref, 'value')).toThrow(Refusal);
    expect(() => encode('codex', { kind: 'local', command: ['x'], args: [], env: { A: [{ env: 'B' }] } })).toThrow(Refusal);
    expect(() => writeVal('opencode', readVal('claude', '${A:-b}', 'value'), 'value')).toThrow(/fallback/);
    expect(() => writeVal('claude', readVal('pi', '!op read x', 'value'), 'value')).toThrow(Refusal);
    expect(() => writeVal('pi', readVal('opencode', '{file:~/x}', 'value'), 'value')).toThrow(Refusal);
  });
  it('never lets plain text turn into a reference or a command', () => {
    for (const text of ['!rm -rf x', '$HOME', 'a$$b', '$!x', 'pa$word']) {
      const val = readVal('codex', text, 'value');
      const pi = writeVal('pi', val, 'value');
      expect(pi.startsWith('!')).toBe(false);
      expect(sameVal(readVal('pi', pi, 'value'), val)).toBe(true);
    }
    expect(() => writeVal('claude', readVal('codex', '${HOME}', 'text'), 'text')).toThrow(Refusal);
    expect(() => writeVal('opencode', readVal('claude', '{env:X}', 'text'), 'text')).toThrow(Refusal);
    expect(() => writeVal('opencode', readVal('claude', '{file:/etc/x}', 'text'), 'text')).toThrow(Refusal);
  });
});

describe('masking', () => {
  const secret = 'hunter2abc';
  it.each([
    [['--token', secret]], [[`--api-key=${secret}`]], [['--header', `X-Thing: ${secret}`]], [['-e', `THING=${secret}`]], [[`API_KEY=${secret}`]],
    [[`postgres://me:${secret}@db/x`]], [[`https://${secret}@x.dev/`]], [[`https://x.dev/?k=${secret}`]], [['-c', `PASSWORD=${secret} run`]], [[`{"apiKey": "${secret}"}`]],
    [[`Authorization: Bearer ${secret}`]],
  ])('hides the secret in %j', (args) => {
    const out = showArgs(args.map((a) => [a]));
    expect(JSON.stringify(out)).not.toContain(secret);
    expect(out.some((a) => a.hidden)).toBe(true);
  });
  it.each(['sk-abcdefghijklmnop1234', 'ghp_abcdefghijklmnopqrstuv1234', '3f2b8c1d9e7a6f5b4c3d2e1f', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.abc', '0b9c6b9e-5b1f-4c57-9d0f-aaaaaaaaaaaa'])('hides %s by its look', (t) => {
    expect(showText([t]).text).toBe(MASK);
    expect(showUrl([`https://x.dev/s/${t}/mcp`]).text).toBe(`https://x.dev/s/${MASK}/mcp`);
  });
  it.each([['-y', '@modelcontextprotocol/server-filesystem', '/Users/me/project1'], ['mcp-remote@0.1.29', 'https://mcp.linear.app/mcp', '--port', '8080', '--transport=http-only']])('leaves ordinary arguments readable', (...args) => {
    expect(showArgs(args.map((a) => [a])).map((a) => a.text)).toEqual(args);
  });
  it('shows a variable’s name but no value or fallback', () => {
    expect(showArgs([['--token'], [{ env: 'T' }]])[1]).toEqual({ text: '${T}' });
    expect(showText([{ env: 'T', or: 'abc' }])).toEqual({ text: `\${T:-${MASK}}`, hidden: true });
    const s = showSpec(decode('claude', { type: 'http', url: 'https://x.dev', headers: { Authorization: 'Bearer ${T}', 'X-Key': secret } }));
    expect(s).toEqual({ kind: 'remote', transport: 'http', url: { text: 'https://x.dev' }, headers: [{ name: 'Authorization', from: 'T' }, { name: 'X-Key' }] });
  });
});
