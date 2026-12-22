import { describe, expect, it } from 'vitest';
import { parseToml } from './toml.js';

const read = (text: string) => JSON.parse(JSON.stringify(parseToml(text)));

describe('parseToml', () => {
  it('reads the shapes a Codex config uses', () => {
    expect(read(`
# a comment
model = "gpt" # after a value
notify = ["node", 'C:\\raw', """
multi \\
   line"""]
n = 1_000
when = 1979-05-27T07:32:00Z
[plugins."figma@openai-curated"]
enabled = true
[plugins."figma@openai-curated".mcp_servers.x]
enabled = false
[[hooks.PreToolUse]]
matcher = "Bash"
[[hooks.PreToolUse.hooks]]
type = "command"
command = '''echo "hi"'''
[[hooks.PreToolUse]]
hooks = [{ type = "command", command = "a\\tb" }, # one
]
[a]
b.c = { d = "\\u00e9" }
`)).toEqual({
      model: 'gpt', notify: ['node', 'C:\\raw', 'multi line'], n: 1000, when: '1979-05-27T07:32:00Z',
      plugins: { 'figma@openai-curated': { enabled: true, mcp_servers: { x: { enabled: false } } } },
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo "hi"' }] }, { hooks: [{ type: 'command', command: 'a\tb' }] }] },
      a: { b: { c: { d: 'é' } } },
    });
  });

  it.each(['a = ', 'a = "x', '[a', 'a = 1 b = 2', 'a', "a = 'x\n'", 'a = [1', 'a = {b = 1', 'a = 1\na.b = 2', 'a = nope', `a = ${'['.repeat(5000)}`])(
    'refuses %j', (text) => { expect(() => parseToml(text)).toThrow(); });

  it('treats __proto__ as a name', () => {
    expect(Object.keys(parseToml('[__proto__]\npolluted = true'))).toEqual(['__proto__']);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});
