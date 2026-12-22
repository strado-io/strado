import { describe, expect, it } from 'vitest';
import { parseToml, setToml, TomlError, TomlRaw } from './toml.js';

const S = ['mcp_servers', 'docs'];
const get = (text: string, path: string[]) => path.reduce<any>((v, k) => v?.[k], parseToml(text).value);

describe('parseToml', () => {
  it('reads every kind of value', () => {
    const { value } = parseToml([
      'a = "x\\n\\u00e9\\"" # note', "b = 'c:\\raw'", 'c = """', 'one \\', '   two"""" ', "d = '''it's'''", 'e = [1, [2, 3], # why', '  "x", ]',
      'f = { g = true, "h i".j = 1_000, }', 'k = 1979-05-27 07:32:00Z', 'l = -3.1e4', 'm."n.o" = 0xff', '[p."q.r"]', 's = {}', '[[t]]', 'u = 1', '[t.v]', 'w = 2', '[[t]]', 'u = 3',
    ].join('\n'));
    expect(value).toMatchObject({ a: 'x\né"', b: 'c:\\raw', c: 'one two"', d: "it's", f: { g: true, 'h i': { j: new TomlRaw('1_000') } }, k: new TomlRaw('1979-05-27 07:32:00Z'),
      l: new TomlRaw('-3.1e4'), m: { 'n.o': new TomlRaw('0xff') }, p: { 'q.r': { s: {} } } });
    expect(value.e).toEqual([new TomlRaw('1'), [new TomlRaw('2'), new TomlRaw('3')], 'x']);
    expect(value.t).toHaveLength(2);
  });
  it.each(['a = ', 'a = "x', 'a = 1 b = 2', '[a', 'a = [1', 'a = 1\na = 2', '[a]\n[a]', 'a = {b = 1}\n[a.c]', 'a.b = 1\n[a]\nb = 2', '= 1', 'a = nope', 'a = "\\q"', '[a]\nb = 1\n[a.b]', '__proto__ = 1'])('refuses %j', (t) => {
    expect(() => parseToml(t)).toThrow(TomlError);
  });
  it('says where, never what', () => {
    try { parseToml('ok = 1\nkey = "sk-very-secret'); } catch (err) { expect(String(err)).toContain('line 2'); expect(String(err)).not.toContain('secret'); return; }
    throw new Error('parsed');
  });
});

describe('setToml', () => {
  const file = [
    '# my config', 'model = "x"   # best', '', '[mcp_servers.docs]  # the docs', 'command = "npx" # run it', 'args = [', '  "-y", # yes', '  "docs",', ']', 'startup_timeout_sec = 20', '',
    '[mcp_servers.docs.env]', "KEY = 'v'", '# about other', '[mcp_servers.other]', 'command = "o"', '', '[tui]', 'theme = "dark"', '',
  ].join('\n');

  it('changes one value and nothing around it', () => {
    expect(setToml(file, [...S, 'command'], 'uvx')).toBe(file.replace('"npx"', '"uvx"'));
    expect(setToml(file, [...S, 'env', 'KEY'], 'w')).toBe(file.replace("'v'", '"w"'));
  });
  it('adds to the right table', () => {
    expect(setToml(file, [...S, 'enabled'], false)).toBe(file.replace('startup_timeout_sec = 20\n', 'startup_timeout_sec = 20\nenabled = false\n'));
    expect(setToml(file, [...S, 'env', 'odd key'], 'w')).toBe(file.replace("KEY = 'v'\n", "KEY = 'v'\n\"odd key\" = \"w\"\n"));
  });
  it('removes a server with its sub-tables, keeping comments about what follows', () => {
    expect(setToml(file, S, undefined)).toBe('# my config\nmodel = "x"   # best\n\n# about other\n[mcp_servers.other]\ncommand = "o"\n\n[tui]\ntheme = "dark"\n');
  });
  it('removes a multi-line list as a whole', () => {
    expect(setToml(file, [...S, 'args'], undefined)).toBe(file.replace('args = [\n  "-y", # yes\n  "docs",\n]\n', ''));
  });
  it('adds a new server at the end, even with no last line break', () => {
    const next = setToml('a = 1', S, { command: 'x', args: ['a"b', 'c\\d'], env: { K: 'v' } });
    expect(next).toBe('a = 1\n\n[mcp_servers.docs]\ncommand = "x"\nargs = ["a\\"b", "c\\\\d"]\n\n[mcp_servers.docs.env]\nK = "v"\n');
  });
  it.each([
    ['dotted', '[mcp_servers]\ndocs.command = "x"\nother.command = "o"\n[z]\n'],
    ['dotted from the root', 'mcp_servers.docs.command = "x"\nmcp_servers.other.command = "o"\n[z]\n'],
    ['inline', '[mcp_servers]\ndocs = { command = "x" }\nother = { command = "o" }\n[z]\n'],
    ['quoted', '[ mcp_servers . "docs" ]\n"command" = "x"\n[mcp_servers.other]\ncommand = "o"\n[z]\n'],
    ['sub-table only', '[mcp_servers.docs.env]\nK = "v"\n[mcp_servers.other]\ncommand = "o"\n[z]\n'],
    ['windows line breaks', '[mcp_servers.docs]\r\ncommand = "x"\r\n\r\n[mcp_servers.other]\r\ncommand = "o"\r\n[z]\r\n'],
  ])('works when it is written %s', (_what, text) => {
    const on = setToml(text, [...S, 'enabled'], false);
    expect(get(on, [...S, 'enabled'])).toBe(false);
    const edited = setToml(on, [...S, 'command'], 'y');
    expect(get(edited, [...S, 'command'])).toBe('y');
    expect(get(edited, ['mcp_servers', 'other'])).toEqual({ command: 'o' });
    const gone = setToml(edited, S, undefined);
    expect(get(gone, ['mcp_servers'])).toEqual({ other: { command: 'o' } });
    expect(get(gone, ['z'])).toEqual({});
    if (text.includes('\r\n')) expect(on.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });
  it('refuses an inline table with comments or line breaks in it', () => {
    expect(() => setToml('[mcp_servers]\ndocs = {\n command = "x", # why\n}\n', [...S, 'enabled'], false)).toThrow(TomlError);
  });
  it('is not fooled by text that looks like a table', () => {
    const text = '[a]\nb = """\n[mcp_servers.docs]\ncommand = "no"\n"""\n';
    const next = setToml(text, S, { command: 'x' });
    expect(next.startsWith(text)).toBe(true);
    expect(setToml(next, S, undefined).trimEnd()).toBe(text.trimEnd());
  });
});
