// Text -> AST. See SPEC.md. The parser never throws: anything it can't read
// stays Markdown, and problems are reported as diagnostics.
import type {
  Connector,
  ConnectorStyle,
  Diagnostic,
  Document,
  Frontmatter,
  MarkdownBlock,
  Page,
  Row,
  Settings,
  Shape,
  ShapeKind,
  ShapeStyle,
  Span,
} from './ast.js';
import {
  CONNECTOR_KINDS,
  CONNECTOR_STYLES,
  HEX,
  KINDS,
  PAGE_SIZES,
  PALETTE,
  SHAPE_STYLES,
  isKnownWord,
} from './vocab.js';

interface Line {
  text: string;
  start: number; // offset of first char
  end: number; // offset after last char (before newline)
  next: number; // offset of next line
  no: number; // 1-based
}

function splitLines(src: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  let no = 1;
  while (start <= src.length) {
    let nl = src.indexOf('\n', start);
    if (nl < 0) nl = src.length;
    let end = nl;
    if (end > start && src[end - 1] === '\r') end--;
    out.push({ text: src.slice(start, end), start, end, next: nl + 1, no: no++ });
    if (nl >= src.length) break;
    start = nl + 1;
  }
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export function parse(src: string): Document {
  const diagnostics: Diagnostic[] = [];
  const lines = splitLines(src);
  const diag = (
    severity: Diagnostic['severity'],
    code: string,
    message: string,
    span: Span,
  ) => {
    const { line, col } = lineCol(lines, span.start);
    diagnostics.push({ severity, code, message, line, col, span });
  };

  // Frontmatter.
  let frontmatter: Frontmatter | null = null;
  let i = 0;
  // Frontmatter: the first line that isn't blank or an HTML comment is "---".
  let f = 0;
  while (f < lines.length) {
    const t = lines[f].text.trim();
    if (t === '') f++;
    else if (t.startsWith('<!--')) {
      while (f < lines.length && !lines[f].text.includes('-->')) f++;
      f++;
    } else break;
  }
  if (lines[f]?.text.trim() === '---') {
    let close = -1;
    for (let j = f + 1; j < lines.length; j++) {
      const t = lines[j].text.trim();
      if (t === '---') {
        close = j;
        break;
      }
      if (t !== '' && !t.startsWith('#') && !/^[A-Za-z][\w-]*\s*:/.test(t)) break;
    }
    if (close > f + 1 || (close === f + 1 && f === 0)) {
      const data: Record<string, string> = {};
      for (let j = f + 1; j < close; j++) {
        const m = /^\s*([A-Za-z][\w-]*)\s*:\s*(.*?)\s*$/.exec(lines[j].text);
        if (m) data[m[1].toLowerCase()] = unquote(m[2].replace(/\s+#.*$/, ''));
      }
      frontmatter = {
        raw: src.slice(lines[f + 1]?.start ?? 0, lines[close].start),
        data,
        span: { start: lines[f].start, end: lines[close].end },
      };
      i = close + 1;
    }
  }
  const settings = readSettings(frontmatter, diag);

  // Pages and blocks.
  const pages: Page[] = [];
  let page = newPage(0, lines[i] ?? lines[lines.length - 1]);
  let md: Line[] = [];
  let inFence: string | null = null;
  const bodyStart = i;

  const flushMd = () => {
    // Trim blank lines at both ends; a block of only blanks is dropped.
    let a = 0,
      b = md.length;
    while (a < b && md[a].text.trim() === '') a++;
    while (b > a && md[b - 1].text.trim() === '') b--;
    if (a < b) {
      const first = md[a],
        last = md[b - 1];
      const block: MarkdownBlock = {
        type: 'markdown',
        source: src.slice(first.start, last.end),
        span: { start: first.start, end: last.end },
        line: first.no,
        endLine: last.no,
      };
      page.blocks.push(block);
    }
    md = [];
  };

  for (; i < lines.length; i++) {
    const ln = lines[i];
    const t = ln.text;
    if (inFence) {
      md.push(ln);
      const m = FENCE.exec(t);
      if (m && m[1][0] === inFence[0] && m[1].length >= inFence.length && t.trim() === m[1]) inFence = null;
      continue;
    }
    const f = FENCE.exec(t);
    if (f) {
      inFence = f[1];
      md.push(ln);
      continue;
    }
    if (t.trim() === '---' && (i === bodyStart || lines[i - 1].text.trim() === '')) {
      flushMd();
      page.span.end = ln.start;
      // A break on the first body line would leave an empty first page.
      if (i !== bodyStart) pages.push(page);
      page = newPage(pages.length, lines[i + 1] ?? ln);
      if (i + 1 < lines.length) page.span.start = lines[i + 1].start;
      continue;
    }
    const row = parseElementLine(ln, diag);
    if (row) {
      flushMd();
      page.blocks.push(row);
      continue;
    }
    md.push(ln);
  }
  flushMd();
  page.span.end = src.length;
  pages.push(page);
  pages.forEach((p, n) => (p.index = n));

  assignIds(pages, diag);
  resolveConnectors(pages, diag);

  return { type: 'document', version: 1, frontmatter, settings, pages, diagnostics };
}

function newPage(index: number, ln: Line): Page {
  return { type: 'page', index, blocks: [], span: { start: ln.start, end: ln.start }, line: ln.no };
}

function unquote(s: string): string {
  const m = /^(["'])(.*)\1$/.exec(s);
  return m ? m[2] : s;
}

function lineCol(lines: Line[], off: number): { line: number; col: number } {
  let lo = 0,
    hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lines[mid].start <= off) lo = mid;
    else hi = mid - 1;
  }
  return { line: lines[lo].no, col: off - lines[lo].start + 1 };
}

type Diag = (s: Diagnostic['severity'], code: string, message: string, span: Span) => void;

export function readSettings(fm: Frontmatter | null, diag?: Diag): Settings {
  const d = fm?.data ?? {};
  const at = fm?.span ?? { start: 0, end: 0 };
  const settings: Settings = {
    page: { name: 'A4', width: 794, height: 1123, landscape: false },
    margin: 48,
    style: 'sketch',
    background: 'white',
  };
  if (d.page) {
    const size = parsePageSize(d.page);
    if (size) settings.page = size;
    else diag?.('warning', 'page-size', `Unknown page size "${d.page}"; using A4.`, at);
  }
  if (d.margin) {
    const n = Number(d.margin.replace(/px$/, ''));
    if (Number.isFinite(n) && n >= 0) settings.margin = n;
    else diag?.('warning', 'margin', `Margin "${d.margin}" is not a number.`, at);
  }
  if (d.style) {
    if (d.style === 'sketch' || d.style === 'clean') settings.style = d.style;
    else diag?.('warning', 'style', `Style is sketch or clean, not "${d.style}".`, at);
  }
  if (d.background) settings.background = d.background;
  if (d.title) settings.title = d.title;
  return settings;
}

export function parsePageSize(v: string): Settings['page'] | null {
  const words = v.trim().toLowerCase().split(/\s+/);
  const landscape = words.includes('landscape');
  const portrait = words.includes('portrait');
  const name = words.filter((w) => w !== 'landscape' && w !== 'portrait')[0] ?? 'a4';
  let w: number, h: number;
  const m = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/.exec(name);
  if (m) {
    w = +m[1];
    h = +m[2];
  } else if (PAGE_SIZES[name]) {
    [w, h] = PAGE_SIZES[name];
  } else return null;
  if ((landscape && h > w) || (portrait && w > h)) [w, h] = [h, w];
  const pretty = m ? `${w}x${h}` : name === 'letter' || name === 'slide' || name === 'square' ? name : name.toUpperCase();
  return { name: pretty, width: w, height: h, landscape: w > h };
}

// ---------------------------------------------------------------- element lines

type Item = Shape | Connector;
type ItemResult = { ok: true; item: Item; end: number } | { ok: false; end: number; why: string; looksLike: boolean };

const ITEM_START = /^(\[|\(|<|!\[)/;

/** Parse a line as an element line, or return null (it's Markdown). */
export function parseElementLine(ln: Line, diag: Diag): Row | null {
  const t = ln.text;
  const indent = /^ */.exec(t)![0].length;
  if (indent > 3) return null;
  let p = indent;
  if (!ITEM_START.test(t.slice(p))) return null;
  if (t.startsWith('[[', p)) return null;
  const items: Item[] = [];
  const warnings: { code: string; msg: string; span: Span }[] = [];
  while (p < t.length) {
    const r = parseItem(t, p, ln.start);
    if (!r.ok) {
      // A line with real items and junk, or a lone near-miss, is worth a warning.
      if (items.length > 0 || r.looksLike) {
        diag('warning', 'not-an-element', `${r.why} This line stays text.`, {
          start: ln.start + p,
          end: ln.start + Math.max(r.end, p + 1),
        });
      }
      return null;
    }
    items.push(r.item);
    for (const w of (r.item as Item & { _warn?: typeof warnings })._warn ?? []) warnings.push(w);
    delete (r.item as Item & { _warn?: unknown })._warn;
    p = r.end;
    // Connector labels: WS "label" ...
    if (r.item.type === 'connector') {
      for (;;) {
        const m = /^[ \t\u00a0]+"((?:[^"\\]|\\.)*)"/.exec(t.slice(p));
        if (!m) break;
        const s = ln.start + p + m[0].indexOf('"');
        r.item.labels.push(unescape(m[1]));
        r.item.parts.labels.push({ start: s, end: ln.start + p + m[0].length });
        p += m[0].length;
        r.item.span.end = ln.start + p;
      }
    }
    const ws = /^[ \t\u00a0]*/.exec(t.slice(p))![0].length;
    if (ws === 0 && p < t.length) {
      diag('warning', 'not-an-element', `Put a space between items (at "${t.slice(p, p + 12)}"). This line stays text.`, {
        start: ln.start + p,
        end: ln.start + t.length,
      });
      return null;
    }
    p += ws;
  }
  for (const w of warnings) diag('warning', w.code, w.msg, w.span);
  for (const it of items) {
    it.line = ln.no;
    if (it.type === 'connector' && it.refs.length < 2) {
      diag('error', 'connector-refs', `A connector needs two shapes: [A, B]!${it.kind}.`, it.span);
    }
  }
  return { type: 'row', items, span: { start: ln.start, end: ln.end }, line: ln.no };
}

function findClose(t: string, p: number, close: string): number {
  for (let i = p; i < t.length; i++) {
    if (t[i] === '\\') {
      i++;
      continue;
    }
    if (t[i] === close) return i;
  }
  return -1;
}

function parseItem(t: string, p: number, base: number): ItemResult {
  const fail = (why: string, end: number, looksLike = false): ItemResult => ({ ok: false, why, end, looksLike });
  const startP = p;
  let isImage = false;
  if (t.startsWith('![', p)) {
    isImage = true;
    p += 1;
  }
  const open = t[p];
  const close = open === '[' ? ']' : open === '(' ? ')' : open === '<' ? '>' : '';
  if (!close) return fail(`"${t.slice(startP, startP + 12)}" is not a shape.`, p);
  if (t.startsWith('[[', p)) return fail('[[...]] is a wiki link, not a shape.', p + 2);
  const ce = findClose(t, p + 1, close);
  if (ce < 0) return fail(`No closing ${close}.`, t.length);
  const textSpan = { start: base + p + 1, end: base + ce };
  const rawText = t.slice(p + 1, ce);
  p = ce + 1;
  let target: string | undefined;
  let targetSpan: Span | undefined;
  if (open === '[' && t[p] === '(') {
    const te = findClose(t, p + 1, ')');
    if (te < 0) return fail('No closing ) after the link.', t.length);
    target = t.slice(p + 1, te).trim();
    targetSpan = { start: base + p + 1, end: base + te };
    p = te + 1;
  } else if (isImage) {
    return fail('An image needs a source: ![alt](src).', p);
  }
  // Modifiers.
  const modsStart = p;
  type Mod =
    | { k: 'word'; v: string; s: Span }
    | { k: 'hex'; v: string; s: Span }
    | { k: 'at'; x: number; y: number; s: Span }
    | { k: 'size'; w: number; h?: number; s: Span }
    | { k: 'id'; v: string; s: Span };
  const mods: Mod[] = [];
  for (;;) {
    const c = t[p];
    const rest = t.slice(p);
    let m: RegExpExecArray | null;
    if (c === '!') {
      if ((m = /^!(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})(?![\w])/.exec(rest))) {
        mods.push({ k: 'hex', v: m[1].toLowerCase(), s: { start: base + p, end: base + p + m[0].length } });
      } else if ((m = /^!([A-Za-z][A-Za-z0-9-]*)/.exec(rest))) {
        mods.push({ k: 'word', v: m[1].toLowerCase(), s: { start: base + p, end: base + p + m[0].length } });
      } else break;
    } else if (c === '@') {
      if (!(m = /^@(-?\d+),(-?\d+)/.exec(rest))) break;
      mods.push({ k: 'at', x: +m[1], y: +m[2], s: { start: base + p, end: base + p + m[0].length } });
    } else if (c === '~') {
      if (!(m = /^~(\d+)(?:,(\d+))?/.exec(rest))) break;
      mods.push({
        k: 'size',
        w: +m[1],
        h: m[2] !== undefined ? +m[2] : undefined,
        s: { start: base + p, end: base + p + m[0].length },
      });
    } else if (c === '^') {
      if (!(m = /^\^([A-Za-z0-9_-]+)/.exec(rest))) break;
      mods.push({ k: 'id', v: m[1], s: { start: base + p, end: base + p + m[0].length } });
    } else break;
    p += m[0].length;
  }
  if (mods.length === 0) {
    if (isImage) return fail('', p);
    return fail(`${t.slice(startP, p)} has no modifier; add one, like !box.`, p, false);
  }
  const first = mods[0];
  if (first.k === 'word' && !isKnownWord(first.v)) {
    return fail(`Unknown modifier !${first.v}.`, p, true);
  }
  // Next char must end the item.
  if (p < t.length && !/[ \t\u00a0]/.test(t[p])) {
    return fail(`Unexpected "${t[p]}" after ${t.slice(startP, p)}.`, p + 1, true);
  }
  const span = { start: base + startP, end: base + p };
  const modsSpan = { start: base + modsStart, end: base + p };
  const warn: { code: string; msg: string; span: Span }[] = [];

  const connKind = mods.find((m) => m.k === 'word' && (CONNECTOR_KINDS as readonly string[]).includes(m.v)) as
    | { v: 'arrow' | 'line' }
    | undefined;

  if (connKind) {
    if (open !== '[' || isImage) return fail('Connectors use square brackets: [A, B]!arrow.', p, true);
    if (target) warn.push({ code: 'connector-link', msg: 'A connector cannot be a link; the link is ignored.', span });
    const refs: string[] = [];
    const refSpans: Span[] = [];
    let s = 0;
    const pushRef = (a: number, b: number) => {
      const raw = rawText.slice(a, b);
      const lead = raw.length - raw.trimStart().length;
      const trail = raw.length - raw.trimEnd().length;
      refs.push(unescape(raw.trim()));
      refSpans.push({ start: textSpan.start + a + lead, end: textSpan.start + b - trail });
    };
    for (let i = 0; i < rawText.length; i++) {
      if (rawText[i] === '\\') {
        i++;
        continue;
      }
      if (rawText[i] === ',') {
        pushRef(s, i);
        s = i + 1;
      }
    }
    pushRef(s, rawText.length);
    const conn: Connector = {
      type: 'connector',
      kind: connKind.v,
      refs,
      targets: refs.map(() => null),
      labels: [],
      styles: [],
      span,
      line: 0,
      col: startP + 1,
      parts: { refs: refSpans, mods: modsSpan, labels: [] },
    };
    for (const m of mods) {
      if (m.k === 'word') {
        if (m.v === 'arrow' || m.v === 'line') {
          conn.kind = m.v;
        } else if (m.v in PALETTE) {
          conn.color = m.v;
          conn.parts.color = m.s;
        } else if ((CONNECTOR_STYLES as string[]).includes(m.v)) {
          if (!conn.styles.includes(m.v as ConnectorStyle)) conn.styles.push(m.v as ConnectorStyle);
        } else warn.push({ code: 'unknown-modifier', msg: `!${m.v} does nothing on a connector.`, span: m.s });
      } else if (m.k === 'hex') {
        conn.color = m.v;
        conn.parts.color = m.s;
      } else {
        warn.push({ code: 'unknown-modifier', msg: 'Connectors have no position, size or id.', span: m.s });
      }
    }
    (conn as Connector & { _warn?: unknown })._warn = warn;
    return { ok: true, item: conn, end: p };
  }

  let kind: ShapeKind = isImage ? 'image' : open === '(' ? 'circle' : open === '<' ? 'diamond' : 'box';
  const text = isImage ? unescape(rawText) : unescape(rawText);
  const shape: Shape = {
    type: 'shape',
    id: '',
    explicitId: false,
    kind,
    text,
    plain: plainText(text),
    styles: [],
    span,
    line: 0,
    col: startP + 1,
    parts: { text: textSpan, mods: modsSpan, styles: {} },
  };
  if (isImage) {
    shape.src = target;
    shape.parts.target = targetSpan;
  } else if (target !== undefined) {
    shape.href = target;
    shape.parts.target = targetSpan;
  }
  for (const m of mods) {
    if (m.k === 'word') {
      if (m.v in KINDS) {
        if (isImage) {
          warn.push({ code: 'unknown-modifier', msg: `An image can't be !${m.v}.`, span: m.s });
          continue;
        }
        kind = KINDS[m.v];
        shape.parts.kind = m.s;
      } else if (m.v in PALETTE) {
        shape.color = m.v;
        shape.parts.color = m.s;
      } else if ((SHAPE_STYLES as string[]).includes(m.v)) {
        const st = m.v as ShapeStyle;
        if (!shape.styles.includes(st)) shape.styles.push(st);
        shape.parts.styles[st] = m.s;
      } else {
        warn.push({
          code: 'unknown-modifier',
          msg: isKnownWord(m.v) ? `!${m.v} only works on connectors.` : `Unknown modifier !${m.v}; ignored.`,
          span: m.s,
        });
      }
    } else if (m.k === 'hex') {
      shape.color = m.v;
      shape.parts.color = m.s;
    } else if (m.k === 'at') {
      shape.at = { x: m.x, y: m.y };
      shape.parts.at = m.s;
    } else if (m.k === 'size') {
      shape.size = m.h === undefined ? { w: m.w } : { w: m.w, h: m.h };
      shape.parts.size = m.s;
    } else if (m.k === 'id') {
      shape.id = m.v;
      shape.explicitId = true;
      shape.parts.id = m.s;
    }
  }
  shape.kind = kind;
  if (kind === 'book' && shape.href) {
    // fine: isbn:, olid:, cover:, or any URL
  } else if (kind !== 'book' && shape.href && /^(isbn|olid|cover):/i.test(shape.href)) {
    warn.push({ code: 'book-target', msg: `${shape.href.split(':')[0]}: links are for !book.`, span });
  }
  (shape as Shape & { _warn?: unknown })._warn = warn;
  return { ok: true, item: shape, end: p };
}

const ESCAPABLE = /\\([\\\[\]()<>,!"^@~#*_`])/g;

export function unescape(s: string): string {
  return s.replace(/\\n/g, '\n').replace(ESCAPABLE, '$1');
}

/** Escape text so it can sit between the given brackets. */
export function escapeText(s: string, close: string = ']'): string {
  let out = s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
  out = out.replace(new RegExp('\\' + close, 'g'), '\\' + close);
  return out;
}

export function plainText(s: string): string {
  return s
    .replace(/\n/g, ' ')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[^\w])[*_]([^*_]+)[*_](?=[^\w]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

// ---------------------------------------------------------------- ids and refs

function allShapes(p: Page): Shape[] {
  const out: Shape[] = [];
  for (const b of p.blocks) if (b.type === 'row') for (const it of b.items) if (it.type === 'shape') out.push(it);
  return out;
}

function assignIds(pages: Page[], diag: Diag) {
  const used = new Map<string, Shape>();
  // Explicit ids first, so auto ids never take them.
  for (const p of pages)
    for (const s of allShapes(p))
      if (s.explicitId) {
        if (used.has(s.id)) diag('warning', 'duplicate-id', `^${s.id} is used twice; arrows go to the first.`, s.span);
        else used.set(s.id, s);
      }
  for (const p of pages)
    for (const s of allShapes(p))
      if (!s.explicitId) {
        const base = slug(s.plain) || slug(s.src?.split('/').pop() ?? '') || s.kind;
        let id = base,
          n = 2;
        while (used.has(id)) id = `${base}-${n++}`;
        s.id = id;
        used.set(id, s);
      }
}

/** Groups of element lines with no other line between them: one drawing each. */
function groupsOf(p: Page): Row[][] {
  const groups: Row[][] = [];
  let cur: Row[] = [];
  for (const b of p.blocks) {
    if (b.type === 'row' && cur.length && b.line === cur[cur.length - 1].line + 1) cur.push(b);
    else if (b.type === 'row') {
      if (cur.length) groups.push(cur);
      cur = [b];
    } else {
      if (cur.length) groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function match(shapes: Shape[], ref: string): { hit: Shape[]; byId: boolean } {
  const caret = ref.startsWith('^');
  const r = caret ? ref.slice(1) : ref;
  let hit = shapes.filter((s) => s.explicitId && s.id === r);
  if (hit.length === 0 && caret) hit = shapes.filter((s) => s.id === r);
  if (hit.length) return { hit, byId: true };
  const plain = plainText(r);
  hit = shapes.filter((s) => s.plain === plain);
  if (hit.length === 0) hit = shapes.filter((s) => s.plain.toLowerCase() === plain.toLowerCase());
  if (hit.length === 0) hit = shapes.filter((s) => s.id === r);
  return { hit, byId: false };
}

function resolveConnectors(pages: Page[], diag: Diag) {
  for (const p of pages) {
    const shapes = allShapes(p);
    for (const group of groupsOf(p)) {
      // A ref looks in its own drawing first, then the rest of the page.
      const local = group.flatMap((b) => b.items.filter((i): i is Shape => i.type === 'shape'));
      for (const b of group)
        for (const it of b.items) {
          if (it.type !== 'connector') continue;
          it.refs.forEach((ref, k) => {
            let { hit, byId } = match(local, ref);
            if (hit.length === 0) ({ hit, byId } = match(shapes, ref));
            if (hit.length === 0) {
              const r = ref.replace(/^\^/, '');
              const elsewhere = pages.some((q) => q !== p && allShapes(q).some((s) => s.plain === plainText(ref) || s.id === r));
              diag(
                'error',
                'unknown-ref',
                elsewhere
                  ? `"${ref}" is on another page; arrows connect shapes on the same page.`
                  : `No shape called "${ref}" on this page.`,
                it.parts.refs[k],
              );
            } else {
              if (hit.length > 1 && !byId)
                diag('warning', 'ambiguous-ref', `"${ref}" matches ${hit.length} shapes; give one a ^id.`, it.parts.refs[k]);
              it.targets[k] = hit[0].id;
            }
          });
        }
    }
  }
}

/** Every shape in the document, in source order. */
export function shapesOf(doc: Document): Shape[] {
  return doc.pages.flatMap(allShapes);
}

export function connectorsOf(page: Page): Connector[] {
  const out: Connector[] = [];
  for (const b of page.blocks) if (b.type === 'row') for (const it of b.items) if (it.type === 'connector') out.push(it);
  return out;
}

export { allShapes as shapesOnPage, HEX };
