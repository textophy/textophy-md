// Textophy md editor: text on the left, pages on the right. Every canvas edit
// becomes a minimal text change (src/edit.ts) dispatched through CodeMirror,
// so undo, history and the file stay in one place: the text.
import '@fontsource/kalam/400.css';
import '@fontsource/kalam/700.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
import { undo, redo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import {
  PALETTE,
  canvasMeasure,
  edit,
  render,
  type Connector,
  type Document,
  type RenderResult,
  type Shape,
  type ShapeBox,
  type ShapeKind,
  type ShapeStyle,
} from '../src/index.js';
import { createEditor, setDecos } from './cm.js';
import { exportPng, exportSvg, printPages } from './export.js';
import { openBookDialog } from './books.js';

type Change = edit.Change;
type Tool = 'select' | ShapeKind | 'arrow' | 'line';

// ---------------------------------------------------------------- files

const exampleText = import.meta.glob('../examples/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const exampleAssets = import.meta.glob('../examples/*.{svg,png,jpg,jpeg,gif,webp}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const EXAMPLES = Object.keys(exampleText)
  .map((k) => k.split('/').pop()!)
  .sort();

const WELCOME = `---
page: A4
style: sketch
---

# Welcome to Textophy md

This whole file is the page. Write Markdown on the left; lines made only of
shapes are drawn as a row. Drag a shape on the right and watch its line change.

(Idea)!yellow  [Draft]!blue  <Good?>!orange  [Publish](https://textophy.me)!green
[Idea, Draft, Good?]!arrow
[Good?, Publish]!arrow "yes"
[Good?, Draft]!arrow!dashed!elbow "not yet"

[Pick a tool above, or press **?** for the whole syntax]!note@520,720~220

| You write | You get |
|---|---|
| \`[Text]!red\` | a red box |
| \`[A, B]!arrow\` | an arrow from A to B |
| \`@x,y\` | a placed shape |

[Dune by Frank Herbert](isbn:9780441013593)!book  [The Hobbit by J.R.R. Tolkien](isbn:9780547928227)!book
`;

interface Source {
  name: string;
  kind: 'example' | 'local' | 'folder' | 'scratch';
  handle?: FileSystemFileHandle;
}

let source: Source = { name: localStorage.getItem('tmd:name') ?? 'untitled.md', kind: 'scratch' };
let folder: FileSystemDirectoryHandle | null = null;
const folderUrls = new Map<string, string>();
let dirty = false;

// ---------------------------------------------------------------- state

const measure = canvasMeasure();
const imageSizes = new Map<string, { w: number; h: number }>();
const loading = new Set<string>();
let result: RenderResult;
let doc: Document;
let text = '';
let zoom = Number(localStorage.getItem('tmd:zoom')) || 0; // 0 = fit
let tool: Tool = 'select';
let selected: { type: 'shape'; id: string } | { type: 'connector'; at: number } | null = null;
let showText = localStorage.getItem('tmd:text') !== 'off';
let showPage = true;

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
const pagesEl = $<HTMLDivElement>('#pages');
const propsEl = $<HTMLDivElement>('#props');
const diagEl = $<HTMLDivElement>('#diag');
const hintEl = $<HTMLDivElement>('#hint');

function resolveSrc(src: string): string {
  if (/^(https?:|data:|blob:)/.test(src)) return src;
  const clean = src.replace(/^\.\//, '');
  if (source.kind === 'example') {
    const hit = exampleAssets[`../examples/${clean}`];
    if (hit) return hit;
  }
  if (source.kind === 'folder' && folder) {
    const u = folderUrls.get(clean);
    if (u) return u;
    void loadFolderFile(clean);
  }
  return src;
}

async function loadFolderFile(path: string) {
  if (!folder || folderUrls.has(path) || loading.has('f:' + path)) return;
  loading.add('f:' + path);
  try {
    let dir = folder;
    const parts = path.split('/');
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const f = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
    folderUrls.set(path, URL.createObjectURL(f));
    schedule();
  } catch {
    /* missing file: the page shows the placeholder */
  }
}

function preloadImages(d: Document) {
  const srcs = new Set<string>();
  for (const p of d.pages)
    for (const b of p.blocks) {
      if (b.type === 'row') for (const it of b.items) it.type === 'shape' && it.kind === 'image' && it.src && srcs.add(it.src);
      else for (const m of b.source.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) srcs.add(m[1]);
    }
  for (const s of srcs) {
    if (imageSizes.has(s) || loading.has(s)) continue;
    const url = resolveSrc(s);
    if (!/^(https?:|data:|blob:|\/)/.test(url)) continue;
    loading.add(s);
    const img = new Image();
    img.onload = () => {
      imageSizes.set(s, { w: img.naturalWidth || 300, h: img.naturalHeight || 200 });
      loading.delete(s);
      schedule();
    };
    img.onerror = () => loading.delete(s);
    img.src = url;
  }
}

// ---------------------------------------------------------------- text pane

const view: EditorView = createEditor(
  $('#cm'),
  localStorage.getItem('tmd:doc') ?? WELCOME,
  () => {
    dirty = true;
    schedule();
  },
  (pos) => selectAt(pos),
);

function dispatch(changes: Change[], select?: { anchor: number; head?: number }) {
  if (!changes.length) return;
  view.dispatch({ changes, selection: select, userEvent: 'input.canvas', scrollIntoView: !!select });
}

function selectAt(pos: number) {
  for (const p of doc.pages)
    for (const b of p.blocks)
      if (b.type === 'row' && pos >= b.span.start && pos <= b.span.end)
        for (const it of b.items)
          if (pos >= it.span.start && pos <= it.span.end) {
            selected = it.type === 'shape' ? { type: 'shape', id: it.id } : { type: 'connector', at: it.span.start };
            drawSelection(true);
            return;
          }
}

function revealInText(span: { start: number; end: number }) {
  view.dispatch({ selection: { anchor: span.start, head: span.end }, scrollIntoView: true });
}

// ---------------------------------------------------------------- render

let raf = 0;
function schedule() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    rerenderAndSelect();
  });
}

function opts() {
  return { measure, imageSize: (s: string) => imageSizes.get(s), resolveSrc, annotate: true };
}

function rerender() {
  text = view.state.doc.toString();
  result = render(text, opts());
  doc = result.doc;
  view.dispatch({ effects: setDecos.of({ doc, diags: result.diagnostics }) });
  drawPages(result);
  drawDiagnostics();
  preloadImages(doc);
  if (selected?.type === 'shape' && !result.boxes[selected.id]) selected = null;
  drawSelection();
  localStorage.setItem('tmd:doc', text);
  document.title = `${dirty ? '• ' : ''}${doc.settings.title ?? source.name} · Textophy md`;
}

function fitZoom(): number {
  const pane = $('#canvas-pane');
  const w = result?.pages[0]?.width ?? 794;
  return Math.max(0.2, Math.min(2, (pane.clientWidth - 64) / w));
}
const z = () => (zoom || fitZoom());

function drawPages(r: RenderResult) {
  const k = z();
  $('#zoom-label').textContent = `${Math.round(k * 100)}%`;
  const scroll = { top: pagesEl.scrollTop, left: pagesEl.scrollLeft };
  pagesEl.innerHTML = r.pages
    .map(
      (p) =>
        `<div class="page${p.overflow ? ' is-overflow' : ''}" data-page="${p.index}" data-source="${p.sourcePage}" style="width:${p.width * k}px;height:${p.height * k}px">` +
        `<div class="page-label">Page ${p.sourcePage + 1}${p.overflow ? ' (overflow)' : ''} · ${r.doc.settings.page.name}</div>${p.svg}<div class="overlay"></div></div>`,
    )
    .join('');
  pagesEl.scrollTop = scroll.top;
  pagesEl.scrollLeft = scroll.left;
}

function drawDiagnostics() {
  const ds = result.diagnostics;
  if (!ds.length) {
    diagEl.innerHTML = '<span class="ok">No problems</span>';
    return;
  }
  diagEl.innerHTML = ds
    .slice(0, 50)
    .map(
      (d, i) =>
        `<button class="d ${d.severity}" data-i="${i}"><span>${d.line}</span>${escHtml(d.message)}${d.code === 'unknown-ref' ? ' <em>Create it</em>' : ''}</button>`,
    )
    .join('');
}

diagEl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  const d = result.diagnostics[+b.dataset.i!];
  if ((e.target as HTMLElement).tagName === 'EM' && d.code === 'unknown-ref') {
    createMissing(text.slice(d.span.start, d.span.end), d.span.start);
    return;
  }
  revealInText(d.span);
  view.focus();
});

function createMissing(ref: string, at: number) {
  const page = doc.pages.find((p) => at >= p.span.start && at <= p.span.end) ?? doc.pages[0];
  const name = ref.replace(/^\^/, '');
  const tok = ref.startsWith('^') ? `[${name}]!box^${name}` : edit.shapeToken({ kind: 'box', text: name.replace(/\\,/g, ',') });
  dispatch([edit.appendLine(doc, text, page.index, tok)]);
}

function escHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// ---------------------------------------------------------------- selection

function selShape(): Shape | null {
  return selected?.type === 'shape' ? (result.boxes[selected.id]?.shape ?? null) : null;
}
function selConnector(): Connector | null {
  if (selected?.type !== 'connector') return null;
  const at = selected.at;
  for (const p of doc.pages) for (const b of p.blocks) if (b.type === 'row') for (const it of b.items) if (it.type === 'connector' && it.span.start === at) return it;
  return null;
}

function drawSelection(scroll = false) {
  pagesEl.querySelectorAll('.overlay').forEach((o) => (o.innerHTML = ''));
  pagesEl.querySelectorAll('.tmd-connector.is-selected').forEach((g) => g.classList.remove('is-selected'));
  const s = selShape();
  const c = selConnector();
  if (s) {
    const b = result.boxes[s.id];
    const ov = pagesEl.querySelector(`.page[data-page="${b.page}"] .overlay`);
    if (ov) {
      const k = z();
      ov.innerHTML =
        `<div class="sel" style="left:${b.x * k}px;top:${b.y * k}px;width:${b.w * k}px;height:${b.h * k}px">` +
        ['nw', 'ne', 'sw', 'se'].map((h) => `<i class="h ${h}" data-h="${h}"></i>`).join('') +
        `${b.flow ? '<span class="tag">in flow</span>' : ''}</div>`;
      if (scroll) ov.querySelector('.sel')!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  if (c) pagesEl.querySelectorAll(`.tmd-connector[data-at="${c.span.start}"]`).forEach((g) => g.classList.add('is-selected'));
  drawProps(s, c);
}

const KIND_BTNS: ShapeKind[] = ['box', 'round', 'circle', 'diamond', 'note', 'text', 'frame', 'db', 'book'];
const STYLE_BTNS: ShapeStyle[] = ['dashed', 'dotted', 'thick', 'fill', 'big', 'small'];

function drawProps(s: Shape | null, c: Connector | null) {
  if (!s && !c) {
    propsEl.hidden = true;
    return;
  }
  propsEl.hidden = false;
  const color = (s ?? c)!.color;
  const swatches =
    `<button class="sw none${!color ? ' on' : ''}" data-color="" title="No color"></button>` +
    Object.entries(PALETTE)
      .map(([n, p]) => `<button class="sw${color === n ? ' on' : ''}" data-color="${n}" title="${n}" style="--c:${p.stroke};--f:${p.fill}"></button>`)
      .join('');
  let html = `<div class="group colors">${swatches}</div>`;
  if (s) {
    if (s.kind !== 'image')
      html += `<div class="group">${KIND_BTNS.map((k) => `<button data-kind="${k}" class="${s.kind === k ? 'on' : ''}">${k}</button>`).join('')}</div>`;
    html += `<div class="group">${STYLE_BTNS.map((st) => `<button data-style="${st}" class="${s.styles.includes(st) ? 'on' : ''}">${st}</button>`).join('')}</div>`;
    html += `<div class="group">`;
    if (s.kind !== 'image') html += `<button data-act="link" title="Link to a page, file or website">${s.href ? 'Link ✓' : 'Link'}</button>`;
    if (s.at) html += `<button data-act="unplace" title="Remove @x,y: back into the row">Back to flow</button>`;
    if (s.size) html += `<button data-act="autosize" title="Remove ~w,h">Auto size</button>`;
    html += `<button data-act="duplicate">Duplicate</button><button data-act="delete" class="danger">Delete</button></div>`;
  } else if (c) {
    html += `<div class="group"><button data-ckind="arrow" class="${c.kind === 'arrow' ? 'on' : ''}">arrow</button><button data-ckind="line" class="${c.kind === 'line' ? 'on' : ''}">line</button></div>`;
    html += `<div class="group">${(['dashed', 'dotted', 'thick', 'both', 'elbow'] as const).map((st) => `<button data-cstyle="${st}" class="${c.styles.includes(st) ? 'on' : ''}">${st}</button>`).join('')}</div>`;
    html += `<div class="group"><button data-act="label">Label</button><button data-act="delete" class="danger">Delete</button></div>`;
  }
  propsEl.innerHTML = html;
}

propsEl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  const s = selShape();
  const c = selConnector();
  const d = b.dataset;
  if (d.color !== undefined) {
    if (s) dispatch([edit.setColor(s, d.color || null)]);
    else if (c) dispatch([edit.setColor(c, d.color || null)]);
  } else if (d.kind && s) dispatch([edit.setKind(text, s, d.kind as ShapeKind)]);
  else if (d.style && s) dispatch(edit.toggleStyle(s, d.style as ShapeStyle));
  else if (d.cstyle && c) dispatch(edit.toggleConnectorStyle(c, d.cstyle as 'dashed', text));
  else if (d.ckind && c) dispatch(edit.setConnectorKind(c, d.ckind as 'arrow', text));
  else if (d.act) action(d.act);
});

function action(act: string) {
  const s = selShape();
  const c = selConnector();
  switch (act) {
    case 'unplace':
      if (s) dispatch(edit.unplace(s));
      break;
    case 'autosize':
      if (s) dispatch(edit.clearSize(s));
      break;
    case 'delete':
      if (s) dispatch(edit.deleteShape(doc, text, s));
      else if (c) dispatch([edit.removeItem(doc, text, c)]);
      selected = null;
      break;
    case 'duplicate':
      if (s) duplicate(s);
      break;
    case 'link':
      if (s) {
        const v = prompt('Link to a website, a page (#page-2) or a file (notes.md). Empty removes it.', s.href ?? '');
        if (v !== null) dispatch(edit.setHref(text, s, v.trim() || null));
      }
      break;
    case 'label':
      if (c) {
        const v = prompt('Label for the first segment', c.labels[0] ?? '');
        if (v === null) break;
        const q = `"${v.replace(/"/g, '\\"')}"`;
        if (c.parts.labels[0]) dispatch([{ from: c.parts.labels[0].start, to: c.parts.labels[0].end, insert: v ? q : '' }]);
        else if (v) dispatch([{ from: c.parts.mods.end, to: c.parts.mods.end, insert: ' ' + q }]);
      }
      break;
  }
}

function duplicate(s: Shape) {
  const b = result.boxes[s.id];
  const tok = text.slice(s.span.start, s.span.end).replace(/\^[\w-]+/, '').replace(/@-?\d+,-?\d+/, '');
  const placed = `${tok.replace(/(~\d+(,\d+)?)$/, '')}@${snap(b.x + 20)},${snap(b.y + 20)}${s.parts.size ? text.slice(s.parts.size.start, s.parts.size.end) : ''}`;
  pendingSelect = { page: b.sourcePage, token: placed };
  dispatch([edit.appendLine(doc, text, b.sourcePage, placed)]);
}

// ---------------------------------------------------------------- canvas

const snap = (v: number, free = false) => (free ? Math.round(v) : Math.round(v / 10) * 10);

function pagePoint(e: { clientX: number; clientY: number }, pageEl: Element) {
  const r = pageEl.getBoundingClientRect();
  const k = z();
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}

function hitTest(page: number, p: { x: number; y: number }): ShapeBox | null {
  const list = Object.values(result.boxes).filter((b) => b.page === page);
  const zkey = (b: ShapeBox) => (b.flow ? 0 : 1e9) + b.shape.span.start;
  const solid = list.filter((b) => b.shape.kind !== 'frame').sort((a, b) => zkey(b) - zkey(a));
  for (const b of solid) if (p.x >= b.x - 3 && p.x <= b.x + b.w + 3 && p.y >= b.y - 3 && p.y <= b.y + b.h + 3) return b;
  for (const b of list.filter((x) => x.shape.kind === 'frame').reverse()) {
    const inside = p.x >= b.x - 6 && p.x <= b.x + b.w + 6 && p.y >= b.y - 6 && p.y <= b.y + b.h + 6;
    const deep = p.x > b.x + 8 && p.x < b.x + b.w - 8 && p.y > b.y + 30 && p.y < b.y + b.h - 8;
    if (inside && !deep) return b;
  }
  return null;
}

type Drag =
  | { kind: 'move'; box: ShapeBox; start: { x: number; y: number }; moved: boolean }
  | { kind: 'resize'; box: ShapeBox; h: string; start: { x: number; y: number } }
  | { kind: 'create'; page: Element; source: number; start: { x: number; y: number }; el: HTMLDivElement }
  | { kind: 'connect'; from: ShapeBox; page: Element; line: SVGLineElement };
let drag: Drag | null = null;
let preview: Change[] | null = null;
let pendingSelect: { page: number; token: string; edit?: boolean } | null = null;

pagesEl.addEventListener('click', (e) => {
  // Links inside pages only open with Ctrl/⌘; a plain click selects.
  const a = (e.target as Element).closest('a');
  if (a) e.preventDefault();
});

pagesEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const t = e.target as HTMLElement;
  const pageEl = t.closest('.page');
  if (!pageEl) {
    selected = null;
    drawSelection();
    return;
  }
  pagesEl.focus({ preventScroll: true });
  const page = +(pageEl as HTMLElement).dataset.page!;
  const p = pagePoint(e, pageEl);

  if (t.dataset.h && selShape()) {
    drag = { kind: 'resize', box: result.boxes[selShape()!.id], h: t.dataset.h, start: p };
    e.preventDefault();
    return;
  }
  const ghost = t.closest('.tmd-ghost-shape') as SVGGElement | null;
  if (ghost) {
    createMissingFromGhost(ghost.dataset.ref!, page);
    return;
  }

  if (tool === 'select') {
    const hit = hitTest(page, p);
    if (hit) {
      if ((e.ctrlKey || e.metaKey) && (hit.shape.href || hit.shape.kind === 'book')) {
        followLink(hit.shape);
        return;
      }
      selected = { type: 'shape', id: hit.id };
      revealInText(hit.shape.span);
      drawSelection();
      drag = { kind: 'move', box: hit, start: p, moved: false };
      e.preventDefault();
      return;
    }
    const conn = t.closest('.tmd-connector') as SVGGElement | null;
    if (conn?.dataset.at) {
      selected = { type: 'connector', at: +conn.dataset.at };
      const c = selConnector();
      if (c) revealInText(c.span);
      drawSelection();
      return;
    }
    const src = (t.closest('[data-src]') as SVGGElement | null)?.dataset.src;
    if (src) {
      const [a] = src.split('-').map(Number);
      view.dispatch({ selection: { anchor: a }, scrollIntoView: true });
    }
    selected = null;
    drawSelection();
    return;
  }

  if (tool === 'arrow' || tool === 'line') {
    const hit = hitTest(page, p);
    if (!hit) {
      hint('Start the arrow on a shape, and let go on another.');
      return;
    }
    const ui = ensureUiSvg(pageEl);
    const k = z();
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', String((hit.x + hit.w / 2) * k));
    line.setAttribute('y1', String((hit.y + hit.h / 2) * k));
    line.setAttribute('x2', String(p.x * k));
    line.setAttribute('y2', String(p.y * k));
    ui.appendChild(line);
    drag = { kind: 'connect', from: hit, page: pageEl, line };
    e.preventDefault();
    return;
  }

  if (tool === 'image') {
    const src = prompt('Image link or path (next to the file):', 'https://');
    if (src && src !== 'https://') insertShape({ kind: 'image', text: src.split('/').pop()?.split('.')[0] ?? 'image', src, at: { x: snap(p.x), y: snap(p.y) }, size: { w: 240 } }, +(pageEl as HTMLElement).dataset.source!);
    setTool('select');
    return;
  }
  if (tool === 'book') {
    const source = +(pageEl as HTMLElement).dataset.source!;
    openBookDialog((tok) => {
      insertRaw(`${tok}@${snap(p.x)},${snap(p.y)}`, source);
    });
    setTool('select');
    return;
  }

  // Shape tools: drag a box, or click for the default size.
  const el = document.createElement('div');
  el.className = 'creating';
  pageEl.querySelector('.overlay')!.appendChild(el);
  drag = { kind: 'create', page: pageEl, source: +(pageEl as HTMLElement).dataset.source!, start: p, el };
  e.preventDefault();
});

function ensureUiSvg(pageEl: Element): SVGSVGElement {
  let ui = pageEl.querySelector('svg.ui') as SVGSVGElement | null;
  if (!ui) {
    ui = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ui.classList.add('ui');
    pageEl.querySelector('.overlay')!.appendChild(ui);
  }
  return ui;
}

window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const free = e.altKey;
  if (drag.kind === 'move') {
    const pageEl = pagesEl.querySelector(`.page[data-page="${drag.box.page}"]`)!;
    const p = pagePoint(e, pageEl);
    const dx = p.x - drag.start.x,
      dy = p.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) * z() < 4) return;
    drag.moved = true;
    const s = drag.box.shape;
    preview = [edit.moveShape(s, snap(drag.box.x + dx, free), snap(drag.box.y + dy, free))];
    livePreview();
  } else if (drag.kind === 'resize') {
    const pageEl = pagesEl.querySelector(`.page[data-page="${drag.box.page}"]`)!;
    const p = pagePoint(e, pageEl);
    const b = drag.box;
    let { x, y, w, h } = b;
    const dx = p.x - drag.start.x,
      dy = p.y - drag.start.y;
    if (drag.h.includes('e')) w = b.w + dx;
    if (drag.h.includes('s')) h = b.h + dy;
    if (drag.h.includes('w')) {
      x = b.x + dx;
      w = b.w - dx;
    }
    if (drag.h.includes('n')) {
      y = b.y + dy;
      h = b.h - dy;
    }
    w = Math.max(20, snap(w, free));
    h = Math.max(16, snap(h, free));
    x = snap(x, free);
    y = snap(y, free);
    const s = b.shape;
    const keepRatio = s.kind === 'book' || (s.kind === 'image' && !e.shiftKey);
    if (s.kind === 'book') w = Math.max(40, w);
    const moved = drag.h !== 'se' || !b.flow;
    const changes: Change[] = [];
    if (moved && (x !== b.x || y !== b.y || !b.flow)) changes.push(edit.moveShape(s, x, y));
    changes.push(edit.resizeShape(s, w, keepRatio ? undefined : h));
    preview = changes;
    livePreview();
  } else if (drag.kind === 'create') {
    const p = pagePoint(e, drag.page);
    const k = z();
    const x = Math.min(p.x, drag.start.x),
      y = Math.min(p.y, drag.start.y);
    Object.assign(drag.el.style, {
      left: `${x * k}px`,
      top: `${y * k}px`,
      width: `${Math.abs(p.x - drag.start.x) * k}px`,
      height: `${Math.abs(p.y - drag.start.y) * k}px`,
    });
  } else if (drag.kind === 'connect') {
    const p = pagePoint(e, drag.page);
    drag.line.setAttribute('x2', String(p.x * z()));
    drag.line.setAttribute('y2', String(p.y * z()));
  }
});

window.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if ((d.kind === 'move' || d.kind === 'resize') && preview) {
    const ch = preview;
    preview = null;
    dispatch(ch);
    return;
  }
  if (d.kind === 'create') {
    const p = pagePoint(e, d.page);
    d.el.remove();
    const x = Math.min(p.x, d.start.x),
      y = Math.min(p.y, d.start.y);
    const w = Math.abs(p.x - d.start.x),
      h = Math.abs(p.y - d.start.y);
    const kind = tool as ShapeKind;
    const big = w > 12 && h > 12;
    insertShape(
      {
        kind,
        text: defaultText(kind),
        at: { x: snap(x), y: snap(y) },
        size: big ? (kind === 'text' ? { w: snap(w) } : { w: snap(w), h: snap(h) }) : undefined,
      },
      d.source,
      true,
    );
    if (!e.shiftKey) setTool('select');
    return;
  }
  if (d.kind === 'connect') {
    d.line.remove();
    const page = +(d.page as HTMLElement).dataset.page!;
    const to = hitTest(page, pagePoint(e, d.page));
    if (to && to.id !== d.from.id) dispatch(edit.connect(doc, text, d.from.shape, to.shape, tool === 'line' ? 'line' : 'arrow'));
    if (!e.shiftKey) setTool('select');
  }
});

function livePreview() {
  const r = render(edit.applyChanges(text, preview!), opts());
  drawPages(r);
  const prev = result;
  result = r;
  drawSelection();
  result = prev;
  // Keep the current doc for the drag; only the pixels show the preview.
  const sel = selShape();
  if (sel) {
    const b = r.boxes[sel.id];
    const ov = pagesEl.querySelector('.sel') as HTMLElement | null;
    if (ov && b) Object.assign(ov.style, { left: `${b.x * z()}px`, top: `${b.y * z()}px`, width: `${b.w * z()}px`, height: `${b.h * z()}px` });
  }
}

function defaultText(kind: ShapeKind): string {
  return { box: 'Box', round: 'Step', circle: 'Idea', diamond: 'Yes?', note: 'Note', text: 'Text', frame: 'Frame', db: 'Data', book: 'Book', image: 'image' }[kind];
}

function insertShape(n: edit.NewShape, sourcePage: number, editAfter = false) {
  insertRaw(edit.shapeToken(n), sourcePage, editAfter);
}

function insertRaw(token: string, sourcePage: number, editAfter = false) {
  pendingSelect = { page: sourcePage, token, edit: editAfter };
  dispatch([edit.appendLine(doc, text, sourcePage, token)]);
}

// After a shape is inserted, select it (and edit its text) once rendered.
const afterRender = () => {
  if (!pendingSelect) return;
  const { page, token, edit: ed } = pendingSelect;
  pendingSelect = null;
  const p = doc.pages[page];
  if (!p) return;
  for (const b of [...p.blocks].reverse())
    if (b.type === 'row')
      for (const it of b.items)
        if (it.type === 'shape' && text.slice(it.span.start, it.span.end) === token) {
          selected = { type: 'shape', id: it.id };
          drawSelection(true);
          revealInText(it.span);
          if (ed) startTextEdit(it, true);
          return;
        }
};
function rerenderAndSelect() {
  rerender();
  afterRender();
}

function createMissingFromGhost(ref: string, page: number) {
  const c = doc.pages[result.pages[page].sourcePage];
  const at = c?.span.start ?? 0;
  const d = result.diagnostics.find((x) => x.code === 'unknown-ref' && text.slice(x.span.start, x.span.end) === ref);
  createMissing(ref, d?.span.start ?? at);
}

function followLink(s: Shape) {
  const href = s.kind === 'book' ? (s.href && /^https?:/.test(s.href) ? s.href : s.href?.startsWith('isbn:') ? `https://openlibrary.org/isbn/${s.href.slice(5).replace(/-/g, '')}` : null) : s.href;
  if (!href) return;
  const page = /^#page-(\d+)$/.exec(href);
  if (page) {
    const el = pagesEl.querySelector(`.page[data-source="${+page[1] - 1}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (/^https?:/.test(href)) {
    window.open(href, '_blank', 'noopener');
    return;
  }
  if (/\.md$/i.test(href)) void openRelative(href);
}

async function openRelative(path: string) {
  const name = path.replace(/^\.\//, '');
  if (source.kind === 'example' && exampleText[`../examples/${name}`] !== undefined) return loadExample(name);
  if (source.kind === 'folder' && folder) {
    try {
      const h = await folder.getFileHandle(name);
      return loadText(await (await h.getFile()).text(), { name, kind: 'folder', handle: h });
    } catch {
      /* fall through */
    }
  }
  hint(`Can't open ${name} from here. Open its folder first.`);
}

// ---------------------------------------------------------------- text editing on the page

function startTextEdit(s: Shape, selectAll = false) {
  const b = result.boxes[s.id];
  if (!b) return;
  const ov = pagesEl.querySelector(`.page[data-page="${b.page}"] .overlay`) as HTMLElement;
  const k = z();
  const ta = document.createElement('textarea');
  ta.className = 'inline-edit';
  ta.value = s.text;
  const fs = (s.styles.includes('big') ? 28 : s.styles.includes('small') ? 14 : 18) * k * (doc.settings.page.name === 'slide' ? 1.4 : 1);
  Object.assign(ta.style, {
    left: `${b.x * k}px`,
    top: `${b.y * k}px`,
    width: `${Math.max(b.w, 120) * k}px`,
    height: `${Math.max(b.h, 40) * k}px`,
    fontSize: `${fs}px`,
    fontFamily: doc.settings.style === 'sketch' ? 'Kalam, cursive' : 'Inter, sans-serif',
    textAlign: s.kind === 'frame' ? 'left' : 'center',
  });
  ov.appendChild(ta);
  ta.focus();
  if (selectAll) ta.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    const v = ta.value;
    ta.remove();
    if (!save || v === s.text) return;
    const cur = result.boxes[s.id]?.shape ?? s;
    if (!v.trim() && cur.kind === 'text') dispatch(edit.deleteShape(doc, text, cur));
    else dispatch(edit.setText(doc, text, cur, v));
  };
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') finish(false);
    else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      finish(true);
    }
  });
  ta.addEventListener('blur', () => finish(true));
}

pagesEl.addEventListener('dblclick', (e) => {
  const pageEl = (e.target as Element).closest('.page');
  if (!pageEl) return;
  const page = +(pageEl as HTMLElement).dataset.page!;
  const p = pagePoint(e, pageEl);
  const hit = hitTest(page, p);
  if (hit && hit.shape.kind !== 'image') startTextEdit(hit.shape, true);
  else if (!hit) insertShape({ kind: 'text', text: 'Text', at: { x: snap(p.x), y: snap(p.y) } }, +(pageEl as HTMLElement).dataset.source!, true);
});

// ---------------------------------------------------------------- tools and keys

function setTool(t: Tool) {
  tool = t;
  document.querySelectorAll('#tools [data-tool]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tool === t));
  pagesEl.dataset.tool = t;
  hint(
    t === 'select'
      ? ''
      : t === 'arrow' || t === 'line'
        ? 'Drag from one shape to another. Shift keeps the tool.'
        : t === 'image' || t === 'book'
          ? 'Click where it should go.'
          : 'Click or drag on the page. Shift keeps the tool.',
  );
}

let hintTimer = 0;
function hint(s: string) {
  hintEl.textContent = s;
  hintEl.classList.toggle('on', !!s);
  clearTimeout(hintTimer);
  if (s && tool === 'select') hintTimer = window.setTimeout(() => hint(''), 3500);
}

$('#tools').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-tool]') as HTMLElement | null;
  if (b) setTool(b.dataset.tool as Tool);
});

const KEYS: Record<string, Tool> = { v: 'select', r: 'box', u: 'round', o: 'circle', d: 'diamond', n: 'note', c: 'db', f: 'frame', t: 'text', a: 'arrow', l: 'line', i: 'image', b: 'book' };

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void save();
    return;
  }
  if (mod && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    void openFile();
    return;
  }
  const inText = (e.target as HTMLElement).closest('.cm-editor, input, textarea, select, dialog');
  if (inText) return;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    (e.shiftKey ? redo : undo)(view);
    return;
  }
  if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo(view);
    return;
  }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    const s = selShape();
    if (s) duplicate(s);
    return;
  }
  if (mod) return;
  const s = selShape();
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
    e.preventDefault();
    action('delete');
    return;
  }
  if (e.key === 'Escape') {
    selected = null;
    setTool('select');
    drawSelection();
    return;
  }
  if (e.key === 'Enter' && s) {
    e.preventDefault();
    startTextEdit(s, true);
    return;
  }
  if (e.key === '?') {
    ($('#help') as HTMLDialogElement).showModal();
    return;
  }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && s) {
    e.preventDefault();
    const step = e.shiftKey ? 1 : 10;
    const b = result.boxes[s.id];
    dispatch([edit.moveShape(s, b.x + arrows[e.key][0] * step, b.y + arrows[e.key][1] * step)]);
    return;
  }
  const t = KEYS[e.key.toLowerCase()];
  if (t) setTool(t);
});

// ---------------------------------------------------------------- zoom, panes

function setZoom(k: number) {
  zoom = k;
  localStorage.setItem('tmd:zoom', String(k));
  drawPages(result);
  drawSelection();
}

pagesEl.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(Math.max(0.2, Math.min(3, z() * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
  },
  { passive: false },
);

new ResizeObserver(() => {
  if (!zoom && result) {
    drawPages(result);
    drawSelection();
  }
}).observe($('#canvas-pane'));

const divider = $('#divider');
divider.addEventListener('pointerdown', (e) => {
  divider.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const pct = Math.max(18, Math.min(75, (ev.clientX / window.innerWidth) * 100));
    document.documentElement.style.setProperty('--split', `${pct}%`);
    localStorage.setItem('tmd:split', String(pct));
  };
  const up = () => {
    divider.removeEventListener('pointermove', move);
    divider.removeEventListener('pointerup', up);
  };
  divider.addEventListener('pointermove', move);
  divider.addEventListener('pointerup', up);
});
const split = localStorage.getItem('tmd:split');
if (split) document.documentElement.style.setProperty('--split', `${split}%`);

function applyPanes() {
  const main = $('#main');
  main.classList.toggle('no-text', !showText);
  main.classList.toggle('no-page', !showPage);
  localStorage.setItem('tmd:text', showText ? 'on' : 'off');
}

// ---------------------------------------------------------------- files

function loadText(t: string, src: Source) {
  source = src;
  localStorage.setItem('tmd:name', src.name);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t }, selection: { anchor: 0 } });
  dirty = false;
  selected = null;
  $('#filename').textContent = src.name;
  pagesEl.scrollTop = 0;
}

function loadExample(name: string) {
  loadText(exampleText[`../examples/${name}`], { name, kind: 'example' });
  ($('#files') as HTMLSelectElement).value = 'ex:' + name;
}

async function openFile() {
  const w = window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]> };
  if (w.showOpenFilePicker) {
    try {
      const [h] = await w.showOpenFilePicker({ types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } }] });
      loadText(await (await h.getFile()).text(), { name: h.name, kind: 'local', handle: h });
    } catch {
      /* cancelled */
    }
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.md,.markdown,.txt,text/markdown';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (f) loadText(await f.text(), { name: f.name, kind: 'local' });
  };
  input.click();
}

async function openFolder() {
  const w = window as unknown as { showDirectoryPicker?: (o?: unknown) => Promise<FileSystemDirectoryHandle> };
  if (!w.showDirectoryPicker) {
    hint('Opening a folder needs Chrome or Edge. Open a single file instead.');
    return;
  }
  try {
    folder = await w.showDirectoryPicker({ mode: 'readwrite' });
  } catch {
    return;
  }
  folderUrls.forEach((u) => URL.revokeObjectURL(u));
  folderUrls.clear();
  const mds: string[] = [];
  for await (const [name, h] of (folder as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries())
    if (h.kind === 'file' && /\.md$/i.test(name)) mds.push(name);
  mds.sort();
  fillFiles(mds);
  if (mds.length) {
    const h = await folder.getFileHandle(mds[0]);
    loadText(await (await h.getFile()).text(), { name: mds[0], kind: 'folder', handle: h });
    ($('#files') as HTMLSelectElement).value = 'f:' + mds[0];
  }
}

async function save() {
  const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> };
  let h = source.handle;
  if (!h && w.showSaveFilePicker) {
    try {
      h = await w.showSaveFilePicker({ suggestedName: source.name, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] });
      source = { name: h.name, kind: 'local', handle: h };
      $('#filename').textContent = h.name;
    } catch {
      return;
    }
  }
  if (h) {
    try {
      const wr = await (h as unknown as { createWritable(): Promise<{ write(s: string): Promise<void>; close(): Promise<void> }> }).createWritable();
      await wr.write(text);
      await wr.close();
      dirty = false;
      hint(`Saved ${source.name}`);
      document.title = `${doc.settings.title ?? source.name} · Textophy md`;
      return;
    } catch {
      hint('Could not save to that file; downloading instead.');
    }
  }
  download(new Blob([text], { type: 'text/markdown' }), source.name.endsWith('.md') ? source.name : source.name + '.md');
  dirty = false;
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function fillFiles(folderFiles: string[] = []) {
  const sel = $('#files') as HTMLSelectElement;
  sel.innerHTML =
    `<option value="" disabled selected>Examples…</option>` +
    (folderFiles.length ? `<optgroup label="This folder">${folderFiles.map((f) => `<option value="f:${escHtml(f)}">${escHtml(f)}</option>`).join('')}</optgroup>` : '') +
    `<optgroup label="Examples">${EXAMPLES.map((f) => `<option value="ex:${f}">${f.replace(/\.md$/, '')}</option>`).join('')}</optgroup>`;
}

$('#files').addEventListener('change', async (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (v.startsWith('ex:')) loadExample(v.slice(3));
  else if (v.startsWith('f:') && folder) {
    const h = await folder.getFileHandle(v.slice(2));
    loadText(await (await h.getFile()).text(), { name: h.name, kind: 'folder', handle: h });
  }
});

function currentPageIndex(): number {
  const s = selShape();
  if (s) return result.boxes[s.id].page;
  const top = pagesEl.getBoundingClientRect().top;
  let best = 0;
  pagesEl.querySelectorAll('.page').forEach((p, i) => {
    if (p.getBoundingClientRect().top - top < 200) best = i;
  });
  return best;
}

document.querySelector('.bar')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!b) return;
  const base = (source.name || 'page').replace(/\.md$/i, '');
  switch (b.dataset.act) {
    case 'new':
      if (!dirty || confirm('Start a new file? Unsaved changes are kept only in this browser.'))
        loadText('---\npage: A4\n---\n\n# Untitled\n\n', { name: 'untitled.md', kind: 'scratch' });
      break;
    case 'open':
      void openFile();
      break;
    case 'folder':
      void openFolder();
      break;
    case 'save':
      void save();
      break;
    case 'svg':
      void exportSvg(text, currentPageIndex(), opts(), `${base}-${currentPageIndex() + 1}.svg`);
      break;
    case 'png':
      void exportPng(text, currentPageIndex(), opts(), `${base}-${currentPageIndex() + 1}.png`);
      break;
    case 'print':
      void printPages(text, opts());
      break;
    case 'help':
      ($('#help') as HTMLDialogElement).showModal();
      break;
    case 'view-text':
      showText = !showText || !showPage;
      if (!showText) showPage = true;
      applyPanes();
      break;
    case 'view-page':
      showPage = !showPage || !showText;
      if (!showPage) showText = true;
      applyPanes();
      break;
  }
});

document.querySelector('.zoom')!.addEventListener('click', (e) => {
  const act = ((e.target as HTMLElement).closest('[data-act]') as HTMLElement | null)?.dataset.act;
  if (act === 'zoom-in') setZoom(Math.min(3, z() * 1.2));
  if (act === 'zoom-out') setZoom(Math.max(0.2, z() / 1.2));
  if (act === 'zoom-fit') setZoom(0);
});

window.addEventListener('beforeunload', (e) => {
  if (dirty && source.handle) e.preventDefault();
});

// ---------------------------------------------------------------- start

function boot() {
  fillFiles();
  $('#filename').textContent = source.name;
  applyPanes();
  setTool('select');
  rerenderAndSelect();
  document.fonts.ready.then(() => rerenderAndSelect());
  const params = new URLSearchParams(location.search);
  const ex = params.get('example');
  if (ex && exampleText[`../examples/${ex}`] !== undefined) loadExample(ex);
}
boot();
