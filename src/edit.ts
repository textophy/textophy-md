// Edits as minimal text changes. Every function returns changes in the
// coordinates of the current text; apply them together (CodeMirror does, and
// so does applyChanges for tests). Nothing outside the touched part changes.
import type { Connector, Document, Page, Row, Shape, ShapeKind, ShapeStyle } from './ast.js';
import { escapeText, plainText, shapesOnPage } from './parse.js';

export interface Change {
  from: number;
  to: number;
  insert: string;
}

export function applyChanges(text: string, changes: Change[]): string {
  // Same rule as CodeMirror: inserts at one position keep their order.
  const sorted = changes.map((c, i) => ({ c, i })).sort((a, b) => b.c.from - a.c.from || b.c.to - a.c.to || b.i - a.i);
  let out = text;
  for (const { c } of sorted) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

const int = (n: number) => String(Math.round(n));

/** Where a new modifier goes so the order reads kind, color, style, id, @, ~. */
function insertPoint(s: Shape, what: 'color' | 'style' | 'id' | 'at' | 'size'): number {
  const p = s.parts;
  const ends = (spans: ({ end: number } | undefined)[]) => Math.max(p.mods.start, ...spans.filter(Boolean).map((x) => x!.end));
  switch (what) {
    case 'color':
      return ends([p.kind]);
    case 'style':
      return ends([p.kind, p.color, ...Object.values(p.styles)]);
    case 'id':
      return p.at?.start ?? p.size?.start ?? s.span.end;
    case 'at':
      return p.size?.start ?? s.span.end;
    case 'size':
      return s.span.end;
  }
}

export function moveShape(s: Shape, x: number, y: number): Change {
  const v = `@${int(x)},${int(y)}`;
  return s.parts.at ? { from: s.parts.at.start, to: s.parts.at.end, insert: v } : { from: insertPoint(s, 'at'), to: insertPoint(s, 'at'), insert: v };
}

export function resizeShape(s: Shape, w: number, h: number | undefined): Change {
  const v = h === undefined ? `~${int(w)}` : `~${int(w)},${int(h)}`;
  return s.parts.size ? { from: s.parts.size.start, to: s.parts.size.end, insert: v } : { from: s.span.end, to: s.span.end, insert: v };
}

/** Move and resize together (dragging a top or left handle). */
export function setBox(s: Shape, x: number, y: number, w: number, h: number | undefined): Change[] {
  return [moveShape(s, x, y), resizeShape(s, w, h)];
}

/** Back into the flow: drop @x,y. */
export function unplace(s: Shape): Change[] {
  return s.parts.at ? [{ from: s.parts.at.start, to: s.parts.at.end, insert: '' }] : [];
}

export function clearSize(s: Shape): Change[] {
  return s.parts.size ? [{ from: s.parts.size.start, to: s.parts.size.end, insert: '' }] : [];
}

function closer(src: string, s: Shape): string {
  const o = src[s.span.start] === '!' ? '[' : src[s.span.start];
  return o === '(' ? ')' : o === '<' ? '>' : ']';
}

/** Change a shape's text, and every connector ref that named it by text. */
export function setText(doc: Document, src: string, s: Shape, text: string): Change[] {
  const changes: Change[] = [{ from: s.parts.text.start, to: s.parts.text.end, insert: escapeText(text, closer(src, s)) }];
  const page = pageOf(doc, s);
  if (!page) return changes;
  for (const c of connectors(page)) {
    c.targets.forEach((t, k) => {
      if (t === s.id && !c.refs[k].startsWith('^') && !(s.explicitId && c.refs[k] === s.id)) {
        changes.push({ from: c.parts.refs[k].start, to: c.parts.refs[k].end, insert: escapeRef(plainText(text)) });
      }
    });
  }
  return changes;
}

export function escapeRef(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/]/g, '\\]');
}

export function setColor(s: Shape | Connector, color: string | null): Change {
  const p = s.parts.color;
  const v = color ? `!${color}` : '';
  if (p) return { from: p.start, to: p.end, insert: v };
  const at = s.type === 'shape' ? insertPoint(s, 'color') : s.parts.mods.end;
  return { from: at, to: at, insert: v };
}

export function setKind(src: string, s: Shape, kind: ShapeKind): Change {
  const opener = src[s.span.start];
  const def: ShapeKind = opener === '(' ? 'circle' : opener === '<' ? 'diamond' : 'box';
  const k = s.parts.kind;
  // Keep the file tidy: no modifier when the bracket already says it, unless
  // it is the only modifier (an item needs one).
  const onlyMod = k && k.start === s.parts.mods.start && k.end === s.parts.mods.end;
  const v = kind === def && k && !onlyMod ? '' : `!${kind}`;
  if (k) return { from: k.start, to: k.end, insert: v };
  return { from: s.parts.mods.start, to: s.parts.mods.start, insert: kind === def ? '' : `!${kind}` };
}

export function toggleStyle(s: Shape, style: ShapeStyle): Change[] {
  const p = s.parts.styles[style];
  if (p) {
    // Never leave an item without a modifier.
    if (p.start === s.parts.mods.start && p.end === s.parts.mods.end) return [{ from: p.start, to: p.end, insert: '!box' }];
    return [{ from: p.start, to: p.end, insert: '' }];
  }
  const changes: Change[] = [];
  const at = insertPoint(s, 'style');
  // Some styles exclude each other.
  const clash: Record<string, ShapeStyle[]> = { dashed: ['dotted'], dotted: ['dashed'], big: ['small'], small: ['big'] };
  for (const other of clash[style] ?? []) {
    const o = s.parts.styles[other];
    if (o) changes.push({ from: o.start, to: o.end, insert: '' });
  }
  changes.push({ from: at, to: at, insert: `!${style}` });
  return changes;
}

export function setId(s: Shape, id: string): Change {
  if (s.parts.id) return { from: s.parts.id.start, to: s.parts.id.end, insert: `^${id}` };
  const at = insertPoint(s, 'id');
  return { from: at, to: at, insert: `^${id}` };
}

// ---------------------------------------------------------------- lines

export function pageOf(doc: Document, s: Shape | Connector): Page | undefined {
  return doc.pages.find((p) => p.blocks.some((b) => b.type === 'row' && b.items.includes(s)));
}

function rowOf(doc: Document, it: Shape | Connector): Row | undefined {
  for (const p of doc.pages) for (const b of p.blocks) if (b.type === 'row' && b.items.includes(it)) return b;
}

function connectors(page: Page): Connector[] {
  return page.blocks.flatMap((b) => (b.type === 'row' ? b.items.filter((i): i is Connector => i.type === 'connector') : []));
}

/** Remove an item; its line goes too when it was alone there. */
export function removeItem(doc: Document, src: string, it: Shape | Connector): Change {
  const row = rowOf(doc, it)!;
  if (row.items.length === 1) {
    let to = row.span.end;
    if (src[to] === '\r') to++;
    if (src[to] === '\n') to++;
    else if (row.span.start > 0 && src[row.span.start - 1] === '\n') return { from: row.span.start - 1, to: row.span.end, insert: '' };
    return { from: row.span.start, to, insert: '' };
  }
  const idx = row.items.indexOf(it);
  if (idx === 0) {
    const next = row.items[1];
    return { from: it.span.start, to: next.span.start, insert: '' };
  }
  const prev = row.items[idx - 1];
  return { from: prev.span.end, to: it.span.end, insert: '' };
}

/** Delete a shape, and the connector segments that used it. */
export function deleteShape(doc: Document, src: string, s: Shape): Change[] {
  const changes: Change[] = [removeItem(doc, src, s)];
  const page = pageOf(doc, s);
  if (!page) return changes;
  for (const c of connectors(page)) {
    if (!c.targets.includes(s.id)) continue;
    const keep = c.refs.map((_, k) => k).filter((k) => c.targets[k] !== s.id);
    if (keep.length < 2) {
      changes.push(removeItem(doc, src, c));
    } else {
      // Rewrite just the refs list of the chain.
      const first = c.parts.refs[0].start,
        last = c.parts.refs[c.refs.length - 1].end;
      changes.push({ from: first, to: last, insert: keep.map((k) => src.slice(c.parts.refs[k].start, c.parts.refs[k].end)).join(', ') });
    }
  }
  return mergeOverlaps(changes);
}

function mergeOverlaps(changes: Change[]): Change[] {
  const sorted = [...changes].sort((a, b) => a.from - b.from);
  const out: Change[] = [];
  for (const c of sorted) {
    const last = out[out.length - 1];
    if (last && c.from < last.to) {
      if (c.to > last.to) last.to = c.to;
      continue;
    }
    out.push({ ...c });
  }
  return out;
}

/** Insert a new element line at the end of a page. */
export function appendLine(doc: Document, src: string, pageIndex: number, line: string): Change {
  const page = doc.pages[pageIndex] ?? doc.pages[doc.pages.length - 1];
  let end = page.span.end;
  let p = end;
  while (p > page.span.start && /\s/.test(src[p - 1])) p--;
  if (p === page.span.start) {
    // Empty page.
    const isLast = page === doc.pages[doc.pages.length - 1];
    return { from: p, to: p, insert: isLast && p === src.length ? (p > 0 && src[p - 1] !== '\n' ? '\n' : '') + line + '\n' : line + '\n\n' };
  }
  return { from: p, to: p, insert: '\n' + line };
}

export interface NewShape {
  kind: ShapeKind;
  text: string;
  color?: string;
  at?: { x: number; y: number };
  size?: { w: number; h?: number };
  href?: string;
  src?: string;
}

/** The token for a new shape, written the short way. */
export function shapeToken(n: NewShape): string {
  let tok: string;
  const mods: string[] = [];
  if (n.kind === 'image') {
    tok = `![${escapeText(n.text)}](${n.src ?? ''})`;
  } else if (n.kind === 'circle') {
    tok = `(${escapeText(n.text, ')')})`;
  } else if (n.kind === 'diamond') {
    tok = `<${escapeText(n.text, '>')}>`;
  } else {
    tok = `[${escapeText(n.text)}]` + (n.href ? `(${n.href})` : '');
    mods.push(`!${n.kind}`);
  }
  if (n.color) mods.push(`!${n.color}`);
  if (n.at) mods.push(`@${int(n.at.x)},${int(n.at.y)}`);
  if (n.size) mods.push(n.size.h === undefined ? `~${int(n.size.w)}` : `~${int(n.size.w)},${int(n.size.h)}`);
  if (!mods.length) mods.push(n.kind === 'circle' ? '!circle' : n.kind === 'diamond' ? '!diamond' : '!box');
  return tok + mods.join('');
}

/** How a connector should name a shape: its text if that is unique and plain, else ^id. */
export function refFor(page: Page, s: Shape): { ref: string; needsId: boolean } {
  if (s.explicitId) return { ref: s.id, needsId: false };
  const same = shapesOnPage(page).filter((o) => o.plain.toLowerCase() === s.plain.toLowerCase());
  if (s.plain && same.length === 1 && s.plain.length <= 40) return { ref: escapeRef(s.plain), needsId: false };
  return { ref: s.id, needsId: true };
}

/** Changes that add `[A, B]!arrow` at the end of the page (and ^ids if needed). */
export function connect(doc: Document, src: string, a: Shape, b: Shape, kind: 'arrow' | 'line' = 'arrow'): Change[] {
  const page = pageOf(doc, a)!;
  const ra = refFor(page, a),
    rb = refFor(page, b);
  const changes: Change[] = [];
  if (ra.needsId) changes.push(setId(a, a.id));
  if (rb.needsId && b !== a) changes.push(setId(b, b.id));
  changes.push(appendLine(doc, src, page.index, `[${ra.ref}, ${rb.ref}]!${kind}`));
  return changes;
}

/** Set or clear a [ ] shape's link: [text](href). */
export function setHref(src: string, s: Shape, href: string | null): Change[] {
  if (s.kind === 'image') return [];
  const opener = src[s.span.start];
  if (opener === '(' || opener === '<') {
    // Only [ ] can carry a link: (Text) becomes [Text](href)!circle, <Text> becomes [Text](href)!diamond.
    if (!href) return [];
    const kind = opener === '(' ? 'circle' : 'diamond';
    const t = s.parts.text;
    const inner = escapeText(s.text, ']');
    return [
      { from: s.span.start, to: t.end + 1, insert: `[${inner}](${href.replace(/[()\s]/g, encodeURIComponent)})` },
      ...(s.parts.kind ? [] : [{ from: s.parts.mods.start, to: s.parts.mods.start, insert: `!${kind}` }]),
    ];
  }
  const t = s.parts.target;
  if (t) {
    // Replace "(...)" including the parentheses when clearing.
    return href ? [{ from: t.start, to: t.end, insert: href }] : [{ from: t.start - 1, to: t.end + 1, insert: '' }];
  }
  if (!href) return [];
  const at = s.parts.text.end + 1; // after "]"
  return [{ from: at, to: at, insert: `(${href.replace(/[()\s]/g, encodeURIComponent)})` }];
}

export function toggleConnectorStyle(c: Connector, style: 'dashed' | 'dotted' | 'thick' | 'both' | 'elbow', src: string): Change[] {
  const re = new RegExp(`!${style}(?![\\w-])`, 'g');
  const mods = src.slice(c.parts.mods.start, c.parts.mods.end);
  const m = re.exec(mods);
  if (m) return [{ from: c.parts.mods.start + m.index, to: c.parts.mods.start + m.index + m[0].length, insert: '' }];
  const changes: Change[] = [];
  const clash: Record<string, string> = { dashed: 'dotted', dotted: 'dashed' };
  const other = clash[style] && new RegExp(`!${clash[style]}(?![\\w-])`).exec(mods);
  if (other) changes.push({ from: c.parts.mods.start + other.index, to: c.parts.mods.start + other.index + other[0].length, insert: '' });
  changes.push({ from: c.parts.mods.end, to: c.parts.mods.end, insert: `!${style}` });
  return changes;
}

export function setConnectorKind(c: Connector, kind: 'arrow' | 'line', src: string): Change[] {
  const mods = src.slice(c.parts.mods.start, c.parts.mods.end);
  const m = /!(arrow|line)(?![\w-])/.exec(mods);
  return m ? [{ from: c.parts.mods.start + m.index, to: c.parts.mods.start + m.index + m[0].length, insert: `!${kind}` }] : [];
}
