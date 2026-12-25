/** One command of a shell line, its quotes and escapes removed. `piped`: it reads another command's output. */
export type ShellCommand = { words: string[]; piped: boolean };

/** Stands in a word for a command substitution, whose commands are listed on their own. */
const SUBSTITUTION = '$()';
const MAX_DEPTH = 50;

/** Every command a shell line would run: split at `;` `&` `|` `&&` `||`, and
 * those inside `( )`, `$( )`, backticks and `<( )`. Null when the line does
 * not end cleanly (an open quote or bracket). */
export function shellCommands(line: string): ShellCommand[] | null {
  const out: ShellCommand[] = [];
  let i = 0;

  /** Reads up to `close` (or the end of the line); false when it never comes. */
  const list = (close: ')' | '`' | null, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false;
    let words: string[] = [];
    let word: string | null = null;
    let piped = false;
    const add = (s: string) => { word = (word ?? '') + s; };
    const endWord = () => { if (word !== null) words.push(word); word = null; };
    const endCommand = () => { endWord(); if (words.length > 0) out.push({ words, piped }); words = []; piped = false; };
    const nested = (closer: ')' | '`') => { add(SUBSTITUTION); return list(closer, depth + 1); };

    while (i < line.length) {
      const c = line[i++]!;
      const next = line[i];
      if (c === close) { endCommand(); return true; }
      if (c === '\\') {
        if (next === undefined) return false;
        add(next); i++;
      } else if (c === "'") {
        const end = line.indexOf("'", i);
        if (end < 0) return false;
        add(line.slice(i, end)); i = end + 1;
      } else if (c === '"') {
        add('');
        while (line[i] !== '"') {
          const q = line[i++];
          if (q === undefined) return false;
          if (q === '\\') add(line[i++] ?? '');
          else if (q === '`') { if (!nested('`')) return false; }
          else if (q === '$' && line[i] === '(') { i++; if (!nested(')')) return false; }
          else add(q);
        }
        i++;
      } else if (c === '`') {
        if (!nested('`')) return false;
      } else if ((c === '$' || c === '<' || c === '>') && next === '(') {
        i++;
        if (!nested(')')) return false;
      } else if (c === '<' || c === '>' || (c === '&' && next === '>')) {
        // A redirection is its own word, with the file number before it (`2>&1`).
        if (!/^\d*[<>&]*$/.test(word ?? '')) endWord();
        add(c);
        if (c !== '&' && (next === '&' || next === '|')) { add(next); i++; }
      } else if (c === '(') {
        endCommand();
        if (!list(')', depth + 1)) return false;
      } else if (/[;&|)\r\n]/.test(c)) {
        endCommand();
        if (c === '|' && next === '|') i++;
        else if (c === '|') { piped = true; if (next === '&') i++; }
      } else if (/\s/.test(c)) endWord();
      else add(c);
    }
    endCommand();
    return close === null;
  };

  return list(null, 0) ? out : null;
}
