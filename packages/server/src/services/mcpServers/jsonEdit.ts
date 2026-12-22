// One change to a JSON or JSONC text. jsonc-parser's own `modify` lays out the
// lines around a change again, which would rewrite the neighbours of an entry.
import { createScanner, findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';

type Path = (string | number)[];

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];

/** Where the next comma ends, if one comes before anything but comments; else null. */
function commaAfter(text: string, at: number): number | null {
  const scanner = createScanner(text, true);
  scanner.setPosition(at);
  scanner.scan();
  return text[scanner.getTokenOffset()] === ',' ? scanner.getTokenOffset() + 1 : null;
}
/** Past a comment on the same line, which is about what comes before it. */
function pastComment(text: string, at: number): number {
  const m = /^[ \t]*(\/\*[^\n]*?\*\/[ \t]*)*(\/\/[^\r\n]*)?(?=\r?\n|$)/.exec(text.slice(at));
  return at + (m?.[0].trimEnd().length ?? 0);
}

/** Sets the value at `path` (undefined: removes it). An array's length as the last step adds an item. */
export function setJson(text: string, path: Path, value: unknown): string {
  const root = parseTree(text, [], { allowTrailingComma: true });
  if (!root) return setJson('{}', path, value);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const unit = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';
  const pretty = (v: unknown, indent: string) => JSON.stringify(v, null, unit).split('\n').join(nl + indent);
  const flat = (v: unknown): string => (Array.isArray(v) ? `[${v.map(flat).join(', ')}]` : typeof v === 'object' && v !== null
    ? (Object.keys(v).length ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${flat(x)}`).join(', ')} }` : '{}') : JSON.stringify(v));

  const node = findNodeAtLocation(root, path);
  if (node && value !== undefined) {
    const old = text.slice(node.offset, node.offset + node.length);
    return text.slice(0, node.offset) + (old.includes('\n') || typeof value !== 'object' ? pretty(value, indentAt(text, node.offset)) : flat(value)) + text.slice(node.offset + node.length);
  }
  if (node) {
    const item: Node = node.parent?.type === 'property' ? node.parent : node;
    const all = item.parent!.children!;
    let from = item.offset, to = item.offset + item.length;
    const comma = commaAfter(text, to);
    let before = text.slice(0, from), after = text.slice(comma ?? to);
    if (comma === null && all.length > 1) {
      // It was the last one: the comma before it goes instead.
      const prev = all[all.length - 2]!;
      const cut = commaAfter(text, prev.offset + prev.length)!;
      before = text.slice(0, cut - 1) + text.slice(cut, from);
    }
    from = before.length; to = 0;
    // Its line goes too, if nothing else is on it.
    const lead = /[ \t]*$/.exec(before)![0].length;
    const rest = /^[ \t]*(\r?\n)?/.exec(after)![0];
    if (/(^|\n)$/.test(before.slice(0, from - lead)) && rest.includes('\n')) { before = before.slice(0, from - lead); after = after.slice(rest.length); }
    else if (/^[ \t]/.test(after) && /[ \t]$/.test(before)) after = after.replace(/^[ \t]+/, '');
    return before + after;
  }
  if (value === undefined) return text;

  let depth = path.length - 1;
  while (depth > 0 && !findNodeAtLocation(root, path.slice(0, depth))) depth--;
  const into = depth ? findNodeAtLocation(root, path.slice(0, depth))! : root;
  if (into.type !== 'object' && into.type !== 'array') return text;
  const whole = path.slice(depth + 1).reduceRight<unknown>((v, k) => ({ [k]: v }), value);
  const label = into.type === 'object' ? `${JSON.stringify(path[depth])}: ` : '';
  const last = into.children?.[into.children.length - 1];
  if (!last) {
    const indent = indentAt(text, into.offset);
    const open = into.offset + 1;
    const inside = text.slice(open, into.offset + into.length - 1);
    return `${text.slice(0, open)}${nl}${indent}${unit}${label}${pretty(whole, indent + unit)}${inside.trim() ? '' : nl + indent}${inside.trim() ? inside : ''}${text.slice(into.offset + into.length - 1)}`;
  }
  const end = last.offset + last.length;
  if (!text.slice(end, into.offset + into.length).includes('\n')) return `${text.slice(0, end)}, ${label}${flat(whole)}${text.slice(end)}`;
  const comma = commaAfter(text, end);
  const at = pastComment(text, comma ?? end);
  const indent = indentAt(text, last.offset);
  return `${text.slice(0, end)}${comma === null ? ',' : ''}${text.slice(end, at)}${nl}${indent}${label}${pretty(whole, indent)}${comma === null ? '' : ','}${text.slice(at)}`;
}
