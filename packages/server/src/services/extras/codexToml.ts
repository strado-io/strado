// Changing one hook that is written in ~/.codex/config.toml:
//   [[hooks.PreToolUse]]
//   matcher = "Bash"
//   [[hooks.PreToolUse.hooks]]
//   command = "…"
// New hooks go to hooks.json; these stay where the person wrote them.
import { parseToml, quote, type TomlDoc } from '../mcpServers/toml.js';
import { Refusal } from '../mcpServers/values.js';

type Statement = TomlDoc['statements'][number];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, n) => k === b[n]);
const cut = (text: string, from: number, to: number) => {
  const before = text.slice(0, from), after = text.slice(to);
  return before + (before === '' || /\n\r?\n$/.test(before) ? after.replace(/^(\r?\n)+/, '') : after);
};

function find(text: string, event: string, group: number, index: number): { statements: Statement[]; head: Statement; hook: Statement } {
  const { statements } = parseToml(text);
  let g = -1, i = -1, head: Statement | undefined;
  for (const s of statements) {
    if (s.kind !== 'list') continue;
    if (same(s.path, ['hooks', event])) { g++; i = -1; head = s; }
    if (same(s.path, ['hooks', event, 'hooks']) && ++i === index && g === group && head) return { statements, head, hook: s };
  }
  throw new Refusal('has this hook in a form Strado can’t change safely. Change it in the file');
}

export function setTomlCommand(text: string, event: string, group: number, index: number, command: string): string {
  const { statements, hook } = find(text, event, group, index);
  const at = statements.find((s) => s.header === hook && same(s.path, ['hooks', event, 'hooks', 'command']));
  if (!at) throw new Refusal('has this hook in a form Strado can’t change safely. Change it in the file');
  return text.slice(0, at.from) + quote(command) + text.slice(at.to);
}

export function setTomlMatcher(text: string, event: string, group: number, index: number, matcher: string | undefined): string {
  const { statements, head } = find(text, event, group, index);
  const at = statements.find((s) => s.header === head && same(s.path, ['hooks', event, 'matcher']));
  if (matcher === undefined) return at ? text.slice(0, at.start) + text.slice(at.end) : text;
  if (at) return text.slice(0, at.from) + quote(matcher) + text.slice(at.to);
  return `${text.slice(0, head.end)}matcher = ${quote(matcher)}${text.includes('\r\n') ? '\r\n' : '\n'}${text.slice(head.end)}`;
}

/** `whole`: the group goes with it. */
export function cutTomlHook(text: string, event: string, group: number, index: number, whole: boolean): string {
  const { statements, head, hook } = find(text, event, group, index);
  const from = whole ? head : hook;
  let to = hook.end;
  for (const s of statements.slice(statements.indexOf(hook) + 1)) {
    if (s.header !== hook && !(s.kind !== 'list' && s.path.length > 3 && same(s.path.slice(0, 3), hook.path))) break;
    to = s.end;
  }
  return cut(text, from.start, to);
}
