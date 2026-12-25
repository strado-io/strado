// The Files tab's CodeMirror view: editable (with undo) for a file on this
// machine, read-only otherwise. Imported only with import() from FileViewer,
// so CodeMirror stays out of the main bundle. Colours come from
// the app's theme vars (zinc/sky scales, --pane-card), so every preset —
// GitHub Light included — holds without a hex in sight.
import { Annotation, ChangeSet, EditorState, Text, RangeSetBuilder, type SelectionRange, StateEffect, StateField, Transaction } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Decoration, type DecorationSet, EditorView, GutterMarker, WidgetType, gutter, highlightActiveLine, hoverTooltip, showTooltip, type Tooltip, keymap, lineNumbers } from '@codemirror/view';
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { SearchQuery as CmQuery, highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import type { BlameCommit, FileBlame, FileMarks, SearchQuery } from '../../types';
import { blameLabel, mapBlameLines } from './blame';
import { changeStarts, lineMarks, mapMarks, stepChange, type LineMark } from './changes';
import { createFindPanel, openReplace } from './findPanel';
import { registerSelection } from './codeSelection';
import { lineEndings } from './lineEndings';
import { renderHover } from './hoverMarkdown';

// Ctrl-click on a Mac is a right-click (context menu), so there only ⌘ navigates.
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const navMod = (e: MouseEvent | KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey);

const v = (name: string, alpha?: number) => `rgb(var(--${name})${alpha != null ? ` / ${alpha}` : ''})`;

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: v('pane-card'), color: v('zinc-200'), fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: v('zinc-200') },
  '.cm-gutters': { backgroundColor: v('pane-card'), color: v('zinc-600'), border: 'none', fontSize: '11px' },
  '.cm-activeLine': { backgroundColor: v('zinc-50', 0.03) },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: v('zinc-400') },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: v('sky-500', 0.25) },
  '.cm-selectionMatch': { backgroundColor: v('sky-500', 0.12) },
  '.cm-change-gutter': { width: '3px', paddingLeft: '2px' },
  '.cm-searchMatch': { backgroundColor: v('sky-500', 0.2), outline: `1px solid ${v('sky-500', 0.4)}`, borderRadius: '2px' },
  // The current match: the same accent, stronger (there is no amber theme var).
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: v('sky-400', 0.4), outline: `1px solid ${v('sky-300', 0.8)}` },
  '.cm-panels': { backgroundColor: 'transparent', color: v('zinc-200') },
  '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${v('zinc-800', 0.8)}` },
  // The find bar (findPanel.ts): one 32px glass row, and the replace row
  // under it for an editable file.
  '.cm-find': {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px', minHeight: '32px', padding: '0 8px',
    backgroundColor: v('zinc-900', 0.8), backdropFilter: 'blur(12px)', fontSize: '11px',
  },
  '.cm-find-input': {
    flex: '1 1 auto', minWidth: '80px', maxWidth: '320px', height: '22px', padding: '0 8px', marginRight: '6px',
    fontFamily: 'var(--font-mono)', fontSize: '11px', color: v('zinc-100'),
    backgroundColor: v('zinc-950', 0.6), border: `1px solid ${v('zinc-800')}`, borderRadius: '6px', outline: 'none',
  },
  '.cm-find-input:focus': { borderColor: v('zinc-600') },
  // A regex that's broken or too slow to count: the box says so; nothing is highlighted.
  '.cm-find-input.cm-find-bad, .cm-find-input.cm-find-bad:focus': { borderColor: 'rgb(248 113 113 / 0.6)' },
  '.cm-find-input::placeholder': { color: v('zinc-500') },
  '.cm-find-count': { minWidth: '64px', marginRight: '4px', color: v('zinc-500'), fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  '.cm-find-count.cm-find-none': { color: v('zinc-300') },
  '.cm-find-btn': {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '22px', height: '22px', padding: '0 4px',
    fontSize: '11px', color: v('zinc-400'), background: 'transparent', border: '1px solid transparent', borderRadius: '6px', cursor: 'pointer',
  },
  '.cm-find-btn:hover': { color: v('zinc-100'), backgroundColor: v('zinc-50', 0.06) },
  '.cm-find-btn:focus-visible': { outline: `1px solid ${v('sky-400', 0.6)}` },
  '.cm-find-toggle': { fontFamily: 'var(--font-mono)' },
  '.cm-find-toggle.cm-find-on': { color: v('zinc-100') },
  '.cm-find-replace': { display: 'flex', alignItems: 'center', gap: '2px', flexBasis: '100%', height: '30px', paddingLeft: '24px' },
  '.cm-find-replace[hidden]': { display: 'none' },
  '.cm-find-expand': { transition: 'transform 150ms var(--ease-drawer)' },
  '.cm-find-expand.cm-find-open': { transform: 'rotate(90deg)' },
  '.cm-find-word': { width: 'auto', padding: '0 6px' },
  '.cm-find-sep': { width: '1px', height: '14px', margin: '0 4px', backgroundColor: v('zinc-800') },
  '.cm-tooltip': { backgroundColor: v('zinc-900'), color: v('zinc-200'), border: `1px solid ${v('zinc-700')}`, borderRadius: '8px', overflow: 'hidden' },
  '.cm-tooltip-hover': { maxWidth: '560px', maxHeight: '320px', overflow: 'auto' },
  '.cm-hover-doc': { padding: '6px 8px', fontSize: '11px', lineHeight: '1.5' },
  '.cm-hover-code': { margin: '0 0 4px', fontFamily: 'var(--font-mono)', fontSize: '11px', whiteSpace: 'pre-wrap', color: v('zinc-100') },
  '.cm-hover-text': { margin: '0 0 4px', whiteSpace: 'pre-wrap', color: v('zinc-300') },
  '&.cm-nav-mod .cm-content': { cursor: 'pointer' },
  // Line blame: a quiet note after the cursor line; its card on hover.
  '.cm-blame': {
    position: 'relative', marginLeft: '2.5em', color: v('zinc-500'), fontStyle: 'italic', fontSize: '11px',
    whiteSpace: 'nowrap', userSelect: 'none', cursor: 'default',
  },
  '.cm-blame-card': {
    minWidth: '240px', maxWidth: '560px', padding: '8px 10px', fontSize: '11px', lineHeight: '1.5',
    whiteSpace: 'pre-wrap', color: v('zinc-300'), userSelect: 'text',
  },
  '.cm-blame-hash': { fontFamily: 'var(--font-mono)', color: v('sky-400') },
  '.cm-blame-who': { color: v('zinc-200') },
  '.cm-blame-msg': { marginTop: '6px', color: v('zinc-100') },
});

// Only theme scales: keywords and types in the accent, strings and numbers in
// its other shades, comments quiet. Enough to read code by; no rainbow.
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: v('sky-400') },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: v('sky-300') },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: v('sky-200') },
  { tag: [t.number, t.bool, t.null, t.atom], color: v('sky-300') },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: v('zinc-500'), fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], color: v('zinc-100') },
  { tag: [t.propertyName, t.attributeName], color: v('zinc-300') },
  { tag: [t.punctuation, t.bracket, t.operator], color: v('zinc-400') },
  { tag: t.heading, color: v('zinc-100'), fontWeight: '600' },
  { tag: t.link, color: v('sky-400'), textDecoration: 'underline' },
]);

// The change gutter: a bar for added/modified lines, a notch where lines went.
const MARK_CLASS: Record<LineMark, string> = {
  added: 'cm-mark-added bg-emerald-500/80',
  modified: 'cm-mark-modified bg-amber-400/80',
  deleted: 'cm-mark-deleted bg-red-400/80',
};
class ChangeMarker extends GutterMarker {
  constructor(readonly kind: LineMark) { super(); }
  eq(other: ChangeMarker) { return other.kind === this.kind; }
  toDOM() {
    const el = document.createElement('div');
    el.className = `${MARK_CLASS[this.kind]} ${this.kind === 'deleted' ? 'h-0.5 mt-0' : 'h-full'} w-[3px] rounded-sm`;
    el.dataset.mark = this.kind;
    return el;
  }
}
// A ⌘⇧F result opened here: every occurrence of its query marked (as
// CodeMirror's own search does, but without its find panel), the one at the
// cursor as the current one. Ranges are found once per query; moving the
// cursor only changes which one is current.
const MAX_HITS = 2000;
const setHighlight = StateEffect.define<SearchQuery | null>();
const hitMark = Decoration.mark({ class: 'cm-searchMatch' });
const currentMark = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });
type Highlight = { query: SearchQuery | null; ranges: [number, number][]; deco: DecorationSet };
const findAll = (state: EditorState, q: SearchQuery): [number, number][] => {
  const query = new CmQuery({ search: q.q, caseSensitive: !!q.case, regexp: !!q.regex, wholeWord: !!q.word, literal: !q.regex });
  if (!query.valid) return [];
  const out: [number, number][] = [];
  const cursor = query.getCursor(state);
  for (let r = cursor.next(); !r.done && out.length < MAX_HITS; r = cursor.next()) if (r.value.to > r.value.from) out.push([r.value.from, r.value.to]);
  return out;
};
const decorate = (ranges: [number, number][], head: number): DecorationSet => {
  const b = new RangeSetBuilder<Decoration>();
  for (const [from, to] of ranges) b.add(from, to, from <= head && head <= to ? currentMark : hitMark);
  return b.finish();
};
const highlightField = StateField.define<Highlight>({
  create: () => ({ query: null, ranges: [], deco: Decoration.none }),
  update(h, tr) {
    let next = h;
    for (const e of tr.effects) if (e.is(setHighlight)) next = { ...next, query: e.value, ranges: e.value ? findAll(tr.state, e.value) : [] };
    if (next === h && !tr.selection && !tr.docChanged) return h;
    if (next === h && tr.docChanged && h.query) next = { ...h, ranges: findAll(tr.state, h.query) };
    return { ...next, deco: decorate(next.ranges, tr.state.selection.main.head) };
  },
  provide: (f) => EditorView.decorations.from(f, (h) => h.deco),
});

const setMarks = StateEffect.define<FileMarks | null>();
const marksField = StateField.define<FileMarks | null>({
  create: () => null,
  update: (value, tr) => {
    const set = tr.effects.find((e) => e.is(setMarks));
    if (set) return set.value;
    return value && tr.docChanged ? mapMarks(value, tr.changes, tr.startState.doc, tr.newDoc) : value;
  },
});
// Line blame: each line's commit, carried through edits (an edited line is
// uncommitted), and a note at the end of the cursor line.
type BlameState = { lines: (string | null)[]; commits: Record<string, BlameCommit> } | null;
const setBlame = StateEffect.define<FileBlame | null>();
class BlameNote extends WidgetType {
  constructor(readonly hash: string | null, readonly commit: BlameCommit | null, readonly label: string) { super(); }
  eq(other: BlameNote) { return other.hash === this.hash && other.label === this.label; }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-blame';
    el.textContent = this.label;
    if (this.commit) {
      el.addEventListener('mouseenter', () => view.dispatch({ effects: showCard.of(true) }));
      el.addEventListener('mouseleave', () => hideCardSoon(view));
    }
    return el;
  }
}
// The card is a CodeMirror tooltip, so it stays inside the window instead of
// being clipped by the scroller. Leaving the note for the card keeps it up.
const showCard = StateEffect.define<boolean>();
const hideCardSoon = (view: EditorView) => setTimeout(() => {
  if (view.dom.querySelector('.cm-blame:hover, .cm-blame-card:hover')) return;
  if (view.state.field(cardField, false)) view.dispatch({ effects: showCard.of(false) });
}, 150);
const blameCard = (c: BlameCommit, view: EditorView) => {
      const card = document.createElement('div');
      card.className = 'cm-blame-card';
      card.addEventListener('mouseleave', () => hideCardSoon(view));
      const head = document.createElement('div');
      const hash = document.createElement('span');
      hash.className = 'cm-blame-hash';
      hash.textContent = c.hash.slice(0, 8);
      const who = document.createElement('span');
      who.className = 'cm-blame-who';
      who.textContent = ` ${c.author} <${c.authorMail}>`;
      head.append(hash, who);
      const when = document.createElement('div');
      when.textContent = new Date(c.time * 1000).toLocaleString();
      const msg = document.createElement('div');
      msg.className = 'cm-blame-msg';
      msg.textContent = c.message;
      card.append(head, when, msg);
      return card;
};
const cardField = StateField.define<Tooltip | null>({
  create: () => null,
  update: (value, tr) => {
    for (const e of tr.effects) {
      if (!e.is(showCard)) continue;
      if (!e.value) return null;
      const { blame } = tr.state.field(blameField);
      const line = tr.state.doc.lineAt(tr.state.selection.main.head);
      const hash = blame?.lines[line.number - 1];
      const c = hash ? blame!.commits[hash] : undefined;
      return c ? { pos: line.to, above: false, create: (view) => ({ dom: blameCard(c, view) }) } : null;
    }
    return value && (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setBlame))) ? null : value;
  },
  provide: (f) => showTooltip.from(f),
});
const blameNote = (state: EditorState, blame: BlameState): DecorationSet => {
  if (!blame || !blame.lines.length) return Decoration.none;
  const line = state.doc.lineAt(state.selection.main.head);
  if (line.number > blame.lines.length) return Decoration.none;
  const hash = blame.lines[line.number - 1] ?? null;
  const commit = hash ? blame.commits[hash] ?? null : null;
  const widget = new BlameNote(hash, commit, blameLabel(commit, Date.now()));
  return Decoration.set([Decoration.widget({ widget, side: 1 }).range(line.to)]);
};
const blameField = StateField.define<{ blame: BlameState; deco: DecorationSet }>({
  create: () => ({ blame: null, deco: Decoration.none }),
  update: (value, tr) => {
    let blame = value.blame;
    for (const e of tr.effects) if (e.is(setBlame)) blame = e.value ? { lines: e.value.lines, commits: e.value.commits } : null;
    if (blame === value.blame && tr.docChanged && blame) blame = { ...blame, lines: mapBlameLines(blame.lines, tr.changes, tr.startState.doc, tr.newDoc) };
    if (blame === value.blame && !tr.docChanged && !tr.selection) return value;
    return { blame, deco: blameNote(tr.state, blame) };
  },
  provide: (f) => EditorView.decorations.from(f, (b) => b.deco),
});

const changeGutter = gutter({
  class: 'cm-change-gutter',
  markers: (view) => {
    const builder = new RangeSetBuilder<GutterMarker>();
    const doc = view.state.doc;
    const byLine = lineMarks(view.state.field(marksField), doc.lines);
    for (const n of [...byLine.keys()].sort((a, b) => a - b)) {
      const line = doc.line(n);
      builder.add(line.from, line.from, new ChangeMarker(byLine.get(n)!));
    }
    return builder.finish();
  },
});

// Find's next/previous match: brought to the middle of the editor, not left
// at its bottom edge. One already in the middle band stays put, so stepping
// through matches close together doesn't scroll on every step.
const centerMatch = (range: SelectionRange, view: EditorView) => {
  const at = view.coordsAtPos(range.from);
  const box = view.scrollDOM.getBoundingClientRect();
  const inMiddle = at && at.top >= box.top + box.height * 0.2 && at.bottom <= box.bottom - box.height * 0.25;
  return EditorView.scrollIntoView(range, { y: inMiddle ? 'nearest' : 'center' });
};

export type Selection = { from: number; to: number; text: string } | null;
/** 1-based, like the navigation routes. */
export type Pos = { line: number; col: number };
export type NavKind = 'definition' | 'references';

export type CodeView = {
  goToLine(line: number, col?: number): void;
  focus(): void;
  /** Where the cursor is (1-based). */
  cursor(): Pos;
  /** Jump to the next/previous change; returns the line it landed on, or null. */
  step(dir: 1 | -1): number | null;
  /** The change gutter (null clears); `base` is the text the marks describe. */
  setMarks(marks: FileMarks | null, base?: string): void;
  /** Who last changed each line (null clears); shown for the cursor line. */
  setBlame(blame: FileBlame | null, base?: string): void;
  /** Mark every match of a ⌘⇧F query (null clears). */
  setHighlight(q: SearchQuery | null): void;
  /** Replace the text (a reload, or the same file edited in the other pane); not an edit of this view's. */
  setText(text: string): void;
  destroy(): void;
};

/** How much two texts share at the start (`from`) and, after that, at the end (`end`). */
function sameEnds(a: string, b: string): { from: number; end: number } {
  let from = 0;
  while (from < a.length && from < b.length && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let end = 0;
  while (end < a.length - from && end < b.length - from && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  return { from, end };
}

// Text set from outside (setText): not reported back as an edit.
const external = Annotation.define<boolean>();

export async function createCodeView(parent: HTMLElement, o: {
  doc: string;
  path: string;
  language: string | null;
  marks: FileMarks | null;
  onSelection: (s: Selection) => void;
  /** ⌘/Ctrl-click or F12 (definition), ⇧F12 (references), at a 1-based position. */
  onNavigate?: (kind: NavKind, at: Pos) => void;
  /** The hover's markdown at a position, or null; aborted when a newer hover supersedes it. */
  hover?: (at: Pos, signal: AbortSignal) => Promise<string | null>;
  /** The person moved the cursor (click, keys, find) — not goToLine. */
  onCursor?: (at: Pos) => void;
  /** Editable (with undo): every edit reports the whole text. Read-only without. */
  onChange?: (text: string) => void;
}): Promise<CodeView> {
  const editable = !!o.onChange;
  // A CRLF file stays CRLF: the state's line break is \r\n, so the text read back (sliceDoc) and Enter use it.
  const crlf = lineEndings(o.doc) === 'crlf';
  const desc = (o.language && LanguageDescription.matchLanguageName(languages, o.language, true))
    || LanguageDescription.matchFilename(languages, o.path.split('/').pop() ?? o.path);
  const lang = desc ? await desc.load().catch(() => null) : null;

  let view: EditorView;
  const current = () => view.state.doc.lineAt(view.state.selection.main.head).number;
  const posOf = (offset: number): Pos => {
    const line = view.state.doc.lineAt(offset);
    return { line: line.number, col: offset - line.from + 1 };
  };
  const goToLine = (n: number, col = 1) => {
    const line = view.state.doc.line(Math.min(Math.max(1, n), view.state.doc.lines));
    const anchor = Math.min(line.from + Math.max(0, col - 1), line.to);
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
  };
  const navigate = (kind: NavKind) => {
    if (!o.onNavigate) return false;
    o.onNavigate(kind, posOf(view.state.selection.main.head));
    return true;
  };
  // One hover in flight: a newer one cancels the older.
  let hoverAbort: AbortController | null = null;
  const hoverExt = o.hover ? hoverTooltip(async (_view, pos) => {
    hoverAbort?.abort();
    const ac = new AbortController();
    hoverAbort = ac;
    const md = await o.hover!(posOf(pos), ac.signal).catch(() => null);
    if (ac.signal.aborted || !md || !md.trim()) return null;
    return { pos, above: true, create: () => ({ dom: renderHover(md) }) };
  }, { hoverTime: 400 }) : [];
  const modClick = EditorView.domEventHandlers({
    mousedown(e, v) {
      if (!o.onNavigate || e.button !== 0 || !navMod(e)) return false;
      const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      e.preventDefault();
      v.dispatch({ selection: { anchor: pos } });
      o.onNavigate('definition', posOf(pos));
      return true;
    },
    keydown(e, v) { v.dom.classList.toggle('cm-nav-mod', navMod(e)); return false; },
    keyup(e, v) { v.dom.classList.toggle('cm-nav-mod', navMod(e)); return false; },
    // The pointer left: a hover still being looked up is no longer wanted.
    mouseleave() { hoverAbort?.abort(); return false; },
  });
  const step = (dir: 1 | -1) => {
    const to = stepChange(changeStarts(view.state.field(marksField)), current(), dir);
    if (to != null) goToLine(to);
    return to;
  };

  view = new EditorView({
    parent,
    state: EditorState.create({
      doc: o.doc,
      extensions: [
        EditorState.readOnly.of(!editable),
        ...(crlf ? [EditorState.lineSeparator.of('\r\n')] : []),
        ...(editable ? [history()] : []),
        lineNumbers(),
        marksField.init(() => o.marks),
        blameField,
        cardField,
        highlightField,
        changeGutter,
        highlightActiveLine(),
        search({ top: true, literal: true, createPanel: createFindPanel, scrollToMatch: centerMatch }),
        highlightSelectionMatches(),
        keymap.of([
          // Read-only, plain letters are free: n/p walk the changes. Editable,
          // VS Code's Alt-F5 / Shift-Alt-F5 do.
          ...(editable
            ? [{ key: 'Alt-F5', run: () => step(1) != null }, { key: 'Shift-Alt-F5', run: () => step(-1) != null }]
            : [{ key: 'n', run: () => step(1) != null }, { key: 'p', run: () => step(-1) != null }]),
          { key: 'F12', run: () => navigate('definition') },
          { key: 'Shift-F12', run: () => navigate('references') },
          ...(editable ? [{ key: 'Mod-Alt-f', run: openReplace }] : []),
          ...searchKeymap,
          // Typing, ⌘Z / ⇧⌘Z (and Ctrl-Y). Tab is left to move focus, as in the
          // rest of the app; ⌘[ ⌘] stay the Files tab's back/forward, not indent.
          ...(editable ? [...historyKeymap, ...defaultKeymap.filter((b) => b.key !== 'Mod-[' && b.key !== 'Mod-]')] : []),
        ]),
        hoverExt,
        modClick,
        syntaxHighlighting(highlight),
        theme,
        EditorView.lineWrapping,
        ...(lang ? [lang] : []),
        EditorView.updateListener.of((u) => {
          if (o.onChange && u.docChanged && u.transactions.some((tr) => tr.docChanged && !tr.annotation(external))) o.onChange(u.state.sliceDoc());
          if (!u.selectionSet) return;
          const sel = u.state.selection.main;
          if (o.onCursor && u.transactions.some((tr) => tr.isUserEvent('select'))) o.onCursor(posOf(sel.head));
          if (sel.empty) return o.onSelection(null);
          const from = u.state.doc.lineAt(sel.from).number;
          const to = u.state.doc.lineAt(sel.to).number;
          o.onSelection({ from, to, text: u.state.sliceDoc(sel.from, sel.to) });
        }),
      ],
    }),
  });

  // Blame and marks describe `base` (the saved text): carried onto the editor's
  // text, so they sit on the right lines under unsaved edits.
  function sinceBase(base?: string): { changes: ChangeSet; old: Text } | null {
    if (base == null) return null;
    const sep = view.state.lineBreak;
    const from0 = sep === '\n' ? base : base.split(sep).join('\n');
    const cur = view.state.doc.toString();
    if (cur === from0) return null;
    const { from, end } = sameEnds(from0, cur);
    const changes = ChangeSet.of({ from, to: from0.length - end, insert: cur.slice(from, cur.length - end) }, from0.length);
    return { changes, old: Text.of(from0.split('\n')) };
  }
  function blameOnDoc(blame: FileBlame | null, base?: string): FileBlame | null {
    const since = blame && sinceBase(base);
    return since ? { ...blame, lines: mapBlameLines(blame.lines, since.changes, since.old, view.state.doc) } : blame;
  }
  function marksOnDoc(marks: FileMarks | null, base?: string): FileMarks | null {
    const since = marks && sinceBase(base);
    return since ? mapMarks(marks, since.changes, since.old, view.state.doc) : marks;
  }
  registerSelection(view.dom, () => { const { from, to } = view.state.selection.main; return view.state.sliceDoc(from, to); });
  return {
    goToLine,
    focus: () => view.focus(),
    cursor: () => posOf(view.state.selection.main.head),
    step,
    setMarks: (marks, base) => view.dispatch({ effects: setMarks.of(marksOnDoc(marks, base)) }),
    setBlame: (blame, base) => view.dispatch({ effects: setBlame.of(blameOnDoc(blame, base)) }),
    setHighlight: (q) => view.dispatch({ effects: setHighlight.of(q) }),
    setText: (text) => {
      // Compared and diffed with "\n" breaks, where an offset is a document
      // position (a break counts one); inserted with the state's own break.
      const sep = view.state.lineBreak;
      const cur = view.state.doc.toString();
      const next = sep === '\n' ? text : text.split(sep).join('\n');
      if (cur === next) return;
      // Only the part that differs, so the cursor and scroll stay where they were.
      const { from, end } = sameEnds(cur, next);
      const insert = next.slice(from, next.length - end);
      view.dispatch({
        changes: { from, to: cur.length - end, insert: sep === '\n' ? insert : insert.split('\n').join(sep) },
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      });
    },
    destroy: () => { hoverAbort?.abort(); view.destroy(); },
  };
}
