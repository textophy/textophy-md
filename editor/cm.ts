// The text pane: CodeMirror with element highlighting, ! completion and
// diagnostics underlines.
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { COLOR_NAMES, KINDS, PALETTE, type Document, type Diagnostic } from '../src/index.js';

export const setDecos = StateEffect.define<{ doc: Document; diags: Diagnostic[] }>();

const decoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDecos)) value = build(e.value.doc, e.value.diags, tr.state.doc.length);
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function build(doc: Document, diags: Diagnostic[], len: number): DecorationSet {
  const r: Range<Decoration>[] = [];
  const mark = (cls: string, a: number, b: number, attrs?: Record<string, string>) => {
    if (b > a && b <= len) r.push(Decoration.mark({ class: cls, attributes: attrs }).range(a, b));
  };
  for (const p of doc.pages)
    for (const b of p.blocks) {
      if (b.type !== 'row') continue;
      r.push(Decoration.line({ class: 'cm-tmd-row' }).range(b.span.start));
      for (const it of b.items) {
        if (it.type === 'shape') {
          mark('cm-tmd-text', it.parts.text.start, it.parts.text.end);
          if (it.parts.target) mark('cm-tmd-target', it.parts.target.start, it.parts.target.end);
          mark('cm-tmd-mods', it.parts.mods.start, it.parts.mods.end);
          if (it.parts.color && it.color) {
            const c = PALETTE[it.color]?.stroke ?? it.color;
            mark('cm-tmd-color', it.parts.color.start, it.parts.color.end, { style: `--swatch:${c}` });
          }
          if (it.parts.at) mark('cm-tmd-pos', it.parts.at.start, it.parts.at.end);
          if (it.parts.size) mark('cm-tmd-pos', it.parts.size.start, it.parts.size.end);
        } else {
          it.parts.refs.forEach((s) => mark('cm-tmd-ref', s.start, s.end));
          mark('cm-tmd-mods', it.parts.mods.start, it.parts.mods.end);
          it.parts.labels.forEach((s) => mark('cm-tmd-label', s.start, s.end));
        }
      }
    }
  for (const d of diags) {
    const a = Math.min(d.span.start, len),
      b = Math.min(Math.max(d.span.end, a + 1), len);
    if (b > a) r.push(Decoration.mark({ class: `cm-tmd-${d.severity}`, attributes: { title: d.message } }).range(a, b));
  }
  return Decoration.set(r, true);
}

const MODS: { label: string; detail: string }[] = [
  ...Object.keys(KINDS).map((k) => ({ label: k, detail: `shape: ${KINDS[k]}` })),
  ...COLOR_NAMES.map((c) => ({ label: c, detail: 'color' })),
  ...['dashed', 'dotted', 'thick', 'fill', 'big', 'small'].map((s) => ({ label: s, detail: 'style' })),
  { label: 'arrow', detail: 'connector [A, B]!arrow' },
  { label: 'line', detail: 'connector [A, B]!line' },
  { label: 'both', detail: 'arrowheads on both ends' },
  { label: 'elbow', detail: 'right-angled route' },
];

function complete(ctx: CompletionContext) {
  const m = ctx.matchBefore(/[\])>]!(?:[^\s!]*!)*[a-z]*$/);
  if (!m) return null;
  const word = /[a-z]*$/.exec(m.text)![0];
  return {
    from: ctx.pos - word.length,
    options: MODS.map((o) => ({ label: o.label, detail: o.detail, type: o.detail.startsWith('color') ? 'constant' : 'keyword' })),
    validFor: /^[a-z]*$/,
  };
}

const hl = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.35em', fontWeight: '700' },
  { tag: tags.heading2, fontSize: '1.2em', fontWeight: '700' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: '#4C6E18' },
  { tag: tags.url, color: '#6B6251' },
  { tag: tags.monospace, fontFamily: 'ui-monospace, Menlo, monospace', color: '#7A5C22' },
  { tag: tags.processingInstruction, color: '#a89c80' },
  { tag: tags.contentSeparator, color: '#A64B3B', fontWeight: '700' },
  { tag: tags.quote, color: '#6B6251' },
]);

export function createEditor(parent: HTMLElement, text: string, onChange: (v: EditorView) => void, onSelect: (pos: number) => void, extra: Extension[] = []): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        history(),
        EditorView.lineWrapping,
        markdown(),
        syntaxHighlighting(hl),
        autocompletion({ override: [complete], icons: false }),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        decoField,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.view);
          else if (u.selectionSet && u.view.hasFocus) onSelect(u.state.selection.main.head);
        }),
        ...extra,
      ],
    }),
  });
}
