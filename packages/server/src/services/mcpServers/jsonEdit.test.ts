import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';
import { setJson } from './jsonEdit.js';

describe('setJson', () => {
  const file = '{\n\t// keep\n\t"mcp": {\n\t\t"a": { "x": 1 }, // about a\n\t\t"b": { "y": [1,2] } // about b\n\t}\n}\n';
  it('adds after the last one, leaving the others’ layout and comments', () => {
    expect(setJson(file, ['mcp', 'c'], { z: ['q'] })).toBe(file.replace('[1,2] } // about b\n', '[1,2] }, // about b\n\t\t"c": {\n\t\t\t"z": [\n\t\t\t\t"q"\n\t\t\t]\n\t\t}\n'));
    expect(setJson('{\n  "a": [\n    1, // one\n  ],\n}', ['a', 1], 2)).toBe('{\n  "a": [\n    1, // one\n    2,\n  ],\n}');
  });
  it('removes one, with its comma', () => {
    expect(setJson(file, ['mcp', 'a'], undefined)).toBe(file.replace('"a": { "x": 1 },', '').replace('\t\t // about a', '\t\t// about a'));
    expect(setJson('{"a":1,"b":2}', ['b'], undefined)).toBe('{"a":1}');
    expect(setJson('{"a":1,"b":2}', ['a'], undefined)).toBe('{"b":2}');
    expect(setJson('{\n  "a": 1,\n  "b": 2\n}\n', ['b'], undefined)).toBe('{\n  "a": 1\n}\n');
    expect(setJson('{\n  "a": 1\n}\n', ['a'], undefined)).toBe('{\n}\n');
  });
  it('changes a value in place, on one line if it was', () => {
    expect(setJson(file, ['mcp', 'b', 'y'], ['p', 'q'])).toBe(file.replace('[1,2]', '["p", "q"]'));
  });
  it('makes the maps that are missing', () => {
    expect(setJson('{}\n', ['mcpServers', 'a'], { b: 1 })).toBe('{\n  "mcpServers": {\n    "a": {\n      "b": 1\n    }\n  }\n}\n');
    expect(setJson('{"q":1}', ['m', 'a'], { b: 1 })).toBe('{"q":1, "m": { "a": { "b": 1 } }}');
  });
  it('means the same as the change asked for, whatever the layout', () => {
    const layouts = ['{"m":{"a":1,"b":{"c":2}},"n":3}', '{\n"m" : {\n"a": 1 /* x, } */ , "b": {"c":2,},\n// end, {\n},\r\n"n":3}', '{ "m": { "a": 1,\n "b": { "c": 2 } }, "n": 3 }', '{\n  "m": {\n    "a": 1,\n    "b": {\n      "c": 2\n    } /* , */\n  },\n  "n": 3\n}'];
    const steps: [string[], unknown][] = [[['m', 'z'], { q: ['a', { b: 1 }] }], [['m', 'b', 'c'], undefined], [['m', 'b'], undefined], [['m', 'a'], undefined], [['m', 'b', 'd'], 'x'], [['n'], [1]], [['k', 'l'], true]];
    for (const start of layouts) for (const one of steps) for (const two of steps) {
      let text = start; const want: any = parse(start);
      for (const [path, v] of [one, two]) {
        text = setJson(text, path, v);
        let t = want; for (const k of path.slice(0, -1)) { if (t[k] === undefined && v === undefined) { t = {}; break; } t = t[k] ??= {}; }
        if (v === undefined) delete t[path.at(-1)!]; else t[path.at(-1)!] = v;
      }
      const errors: any[] = [];
      expect(parse(text, errors, { allowTrailingComma: true }), text).toEqual(want);
      expect(errors, text).toEqual([]);
    }
  });
});
