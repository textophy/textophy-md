// Document -> one SVG per rendered page, with auto-layout and overflow.
import type { Diagnostic, Document, Shape, Span } from './ast.js';
import { drawSegment, type Placed } from './connectors.js';
import type { Ctx, RenderOptions } from './ctx.js';
import { markdownUnits, type Unit } from './markdown.js';
import { parse, shapesOnPage, connectorsOf } from './parse.js';
import { drawShape, layoutShape, type ShapeLayout } from './shapes.js';
import { FAMILIES, esc, estimate } from './text.js';
import { resolveColor } from './vocab.js';

export interface RenderedPage {
  /** 0-based index among rendered pages. */
  index: number;
  /** Index of the page in the source (continuation pages share it). */
  sourcePage: number;
  overflow: boolean;
  width: number;
  height: number;
  svg: string;
}

export interface ShapeBox {
  id: string;
  page: number;
  sourcePage: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Placed by the flow (no @x,y in the file). */
  flow: boolean;
  shape: Shape;
}

export interface RenderResult {
  doc: Document;
  pages: RenderedPage[];
  boxes: Record<string, ShapeBox>;
  /** Parser diagnostics plus layout warnings. */
  diagnostics: Diagnostic[];
}

const GAP_ROWS = 56;
const GAP_MIXED = 28;
const GAP_BLOCKS = 14;
const GAP_HEADING = 26;
const ROW_GAP_X = 64;
const ROW_GAP_MIN = 24;

interface Build {
  page: RenderedPage;
  frames: string;
  flow: string;
  shapes: string;
  connectors: string;
}

export function render(input: string | Document, options: RenderOptions = {}): RenderResult {
  const doc = typeof input === 'string' ? parse(input) : input;
  const diagnostics = doc.diagnostics.slice();
  const st = doc.settings;
  const lineOf = (off: number) => {
    // Layout warnings carry offsets only; the editor maps them. Line is a best effort.
    for (const p of doc.pages)
      for (const b of p.blocks) if (b.span.start <= off && off <= b.span.end) return b.line;
    return 1;
  };
  const ctx: Ctx = {
    measure: options.measure ?? estimate,
    style: st.style,
    body: 'sans',
    head: st.style === 'sketch' ? 'hand' : 'sans',
    ink: '#1e1e1e',
    dark: !!options.dark,
    scale: !options.embed && st.page.name === 'slide' ? 1.4 : 1,
    background: options.background ?? resolveColor(st.background),
    imageSize: options.imageSize ?? (() => undefined),
    resolveSrc: options.resolveSrc ?? ((s) => s),
    resolveBook: options.resolveBook,
    annotate: options.annotate ?? false,
    warn: (code, message, span: Span, severity = 'warning') => {
      if (diagnostics.some((d) => d.code === code && d.span.start === span.start)) return;
      diagnostics.push({ severity, code, message, span, line: lineOf(span.start), col: 1 });
    },
  };
  const embed = options.embed;
  const W = embed ? Math.max(120, Math.round(embed.width)) : st.page.width,
    m = embed ? (embed.margin ?? 8) : st.margin;
  let H = embed ? 0 : st.page.height;
  const cw = W - 2 * m;
  const top = m,
    bottom = embed ? Infinity : H - m;

  let contentBottom = 0;
  const pages: Build[] = [];
  const boxes: Record<string, ShapeBox> = {};
  const layouts = new Map<string, ShapeLayout>();

  for (const src of doc.pages) {
    const newPage = (overflow: boolean): Build => {
      const b: Build = {
        page: { index: pages.length, sourcePage: src.index, overflow, width: W, height: H, svg: '' },
        frames: '',
        flow: '',
        shapes: '',
        connectors: '',
      };
      pages.push(b);
      return b;
    };
    const first = newPage(false);
    let cur = first;

    // Labels between two shapes need room: pair -> widest label (px).
    const labelRoom = new Map<string, number>();
    for (const c of connectorsOf(src))
      c.labels.forEach((l, k) => {
        const ta = c.targets[k],
          tb = c.targets[k + 1];
        if (!l || !ta || !tb) return;
        const key = [ta, tb].sort().join('\u0000');
        const w = Math.min(160 * ctx.scale, ctx.measure(l, { family: ctx.style === 'sketch' ? 'hand' : 'sans', size: Math.round(15 * ctx.scale) })) + 40;
        labelRoom.set(key, Math.max(labelRoom.get(key) ?? 0, w));
      });

    // Flow units.
    const units: (Unit & { place?: (x: number, y: number, b: Build) => void })[] = [];
    for (const block of src.blocks) {
      if (block.type === 'markdown') {
        for (const u of markdownUnits(block, cw, ctx)) units.push(u);
        continue;
      }
      const flowShapes = block.items.filter((it): it is Shape => it.type === 'shape' && !it.at);
      if (!flowShapes.length) continue;
      // A row keeps 64 px between items, closes up to 24 px to stay on one
      // line, and only then wraps onto further rows.
      const laid = flowShapes.map((s) => {
        const L = layoutShape(s, ctx);
        layouts.set(s.id, L);
        if (L.w > cw) ctx.warn('too-wide', `"${s.plain.slice(0, 30)}" is wider than the page.`, s.span);
        return { s, L };
      });
      const total = laid.reduce((a, x) => a + x.L.w, 0);
      const n = laid.length;
      // Wanted gap after each item: 64 px, or more when a labeled arrow joins the pair.
      const want = laid.map((it, i) =>
        i + 1 < n ? Math.max(ROW_GAP_X, labelRoom.get([it.s.id, laid[i + 1].s.id].sort().join('\u0000')) ?? 0) : 0,
      );
      const sumWant = want.reduce((a, b) => a + b, 0);
      const lines: { items: typeof laid; gaps: number[] }[] = [];
      const minWant = Math.min(...want.slice(0, -1));
      if (total + sumWant <= cw) lines.push({ items: laid, gaps: want });
      else if (n > 1 && ((cw - total) / sumWant) * minWant >= ROW_GAP_MIN) {
        const f = (cw - total) / sumWant;
        lines.push({ items: laid, gaps: want.map((g) => Math.floor(g * f)) });
      } else {
        let cur: typeof laid = [];
        let gaps: number[] = [];
        let lineW = 0;
        laid.forEach((it, i) => {
          const g = cur.length ? want[i - 1] : 0;
          if (cur.length && lineW + g + it.L.w > cw) {
            lines.push({ items: cur, gaps });
            cur = [];
            gaps = [];
            lineW = 0;
          }
          if (cur.length) gaps.push(want[i - 1]);
          lineW += (cur.length ? want[i - 1] : 0) + it.L.w;
          cur.push(it);
        });
        if (cur.length) lines.push({ items: cur, gaps });
      }
      for (const { items: ln, gaps } of lines) {
        const rowW = ln.reduce((a, x) => a + x.L.w, 0) + gaps.slice(0, ln.length - 1).reduce((a, b) => a + b, 0);
        const rowH = Math.max(...ln.map((x) => x.L.h));
        // An elbow arrow going back along this row loops underneath: keep room for it.
        const pos = new Map(ln.map((x, i) => [x.s.id, i]));
        const loops = connectorsOf(src).some(
          (c) =>
            c.styles.includes('elbow') &&
            c.targets.some((t, k) => k + 1 < c.targets.length && t && c.targets[k + 1] && pos.has(t) && pos.has(c.targets[k + 1]!) && pos.get(c.targets[k + 1]!)! < pos.get(t)!),
        );
        units.push({
          h: rowH + (loops ? 44 : 0),
          kind: 'row',
          src: { start: block.span.start, end: block.span.end },
          draw: () => '',
          place: (x0, y0, b) => {
            let x = x0 + (cw - rowW) / 2;
            ln.forEach(({ s, L }, i) => {
              const box = { x, y: y0 + (rowH - L.h) / 2, w: L.w, h: L.h };
              boxes[s.id] = { id: s.id, page: b.page.index, sourcePage: src.index, ...box, flow: true, shape: s };
              const svg = drawShape(s, box, L, ctx);
              if (s.kind === 'frame') b.frames += svg;
              else b.shapes += svg;
              x += L.w + (gaps[i] ?? 0);
            });
          },
        });
      }
    }

    let y = top;
    let prev: Unit['kind'] | null = null;
    for (const u of units) {
      let gap = 0;
      if (prev) {
        if (prev === 'row' && u.kind === 'row') gap = GAP_ROWS;
        else if (u.kind === 'heading') gap = GAP_HEADING;
        else if (prev === 'row' || u.kind === 'row') gap = GAP_MIXED;
        else gap = prev === 'heading' ? 10 : GAP_BLOCKS;
      }
      if (prev && y + gap + u.h > bottom) {
        cur = newPage(true);
        y = top;
        gap = 0;
      }
      if (u.h > bottom - top && u.src)
        ctx.warn('clipped', 'This block is taller than a page; it is cut at the bottom.', { start: u.src.start, end: u.src.end });
      const yy = y + gap;
      if (u.place) u.place(m, yy, cur);
      else {
        const svg = u.draw(m, yy);
        cur.flow += u.src ? `<g data-src="${u.src.start}-${u.src.end}">${svg}</g>` : svg;
      }
      y = yy + u.h;
      prev = u.kind;
    }
    contentBottom = Math.max(contentBottom, y);
    if (pages.some((p) => p.page.sourcePage === src.index && p.page.overflow)) {
      ctx.warn('overflow', `Page ${src.index + 1} is longer than one page; the rest continues on an extra page.`, {
        start: src.span.start,
        end: src.span.start,
      });
    }

    // Placed shapes (frames go behind everything).
    for (const s of shapesOnPage(src)) {
      if (!s.at) continue;
      const L = layoutShape(s, ctx);
      layouts.set(s.id, L);
      const box = { x: s.at.x, y: s.at.y, w: L.w, h: L.h };
      if (box.x < 0 || box.y < 0 || box.x + box.w > W || (!embed && box.y + box.h > H))
        ctx.warn('off-page', `"${s.plain.slice(0, 30) || s.kind}" reaches past the page edge; it is cut.`, s.span);
      if (s.kind !== 'frame') {
        const hit = Object.values(boxes).find(
          (o) => o.flow && o.page === first.page.index && o.x < box.x + box.w && box.x < o.x + o.w && o.y < box.y + box.h && box.y < o.y + o.h,
        );
        if (hit) ctx.warn('covers-flow', `"${s.plain.slice(0, 30) || s.kind}" is placed on top of "${hit.shape.plain.slice(0, 30) || hit.shape.kind}"; move one of them.`, s.span);
      }
      boxes[s.id] = { id: s.id, page: first.page.index, sourcePage: src.index, ...box, flow: false, shape: s };
      const svg = drawShape(s, box, L, ctx);
      if (s.kind === 'frame') first.frames += svg;
      else first.shapes += svg;
    }

    // Connectors.
    const pairTotal = new Map<string, number>();
    const pairCount = new Map<string, number>();
    for (const c of connectorsOf(src))
      for (let k = 0; k + 1 < c.targets.length; k++) {
        const ta = c.targets[k],
          tb = c.targets[k + 1];
        if (!ta || !tb || ta === tb) continue;
        const key = [ta, tb].sort().join('\u0000');
        pairTotal.set(key, (pairTotal.get(key) ?? 0) + 1);
      }
    for (const c of connectorsOf(src)) {
      for (let k = 0; k + 1 < c.targets.length; k++) {
        const ta = c.targets[k],
          tb = c.targets[k + 1];
        const A = ta ? boxes[ta] : undefined;
        const B = tb ? boxes[tb] : undefined;
        if (A && B) {
          if (A.id === B.id) continue;
          if (A.page !== B.page) {
            ctx.warn('split-connector', `The arrow from "${c.refs[k]}" to "${c.refs[k + 1]}" crosses an overflow page break; it isn't drawn.`, c.span);
            continue;
          }
          const key = [A.id, B.id].sort().join('\u0000');
          const n = pairCount.get(key) ?? 0;
          pairCount.set(key, n + 1);
          const total = pairTotal.get(key) ?? 1;
          // Several segments between one pair sit side by side, 14 px apart.
          const offset = total > 1 ? (n - (total - 1) / 2) * 14 * (A.id < B.id ? 1 : -1) : 0;
          pages[A.page].connectors += drawSegment(c, k, pl(A), pl(B), ctx, '', offset);
        } else if (ctx.annotate && (A || B)) {
          // A ghost where the missing shape would be.
          const known = (A ?? B)!;
          const ghost: Placed = { kind: 'box', x: Math.min(known.x + known.w + 60, W - 130), y: known.y, w: 120, h: 48 };
          if (ghost.x < known.x + known.w) ghost.y = known.y + known.h + 50;
          const missing = A ? c.refs[k + 1] : c.refs[k];
          const g = pages[known.page];
          g.connectors +=
            drawSegment(c, k, A ? pl(A) : ghost, B ? pl(B) : ghost, ctx, ' tmd-ghost') +
            `<g class="tmd-ghost-shape" data-ref="${esc(missing)}" data-line="${c.line}"><rect x="${ghost.x}" y="${ghost.y}" width="${ghost.w}" height="${ghost.h}" rx="6" fill="#fff5f5" stroke="#e03131" stroke-dasharray="6 5"/><text x="${ghost.x + ghost.w / 2}" y="${ghost.y + 29}" text-anchor="middle" font-family="${esc(FAMILIES.sans)}" font-size="13" fill="#e03131">${esc(missing.slice(0, 16))}?</text></g>`;
        }
      }
    }
  }

  if (embed) {
    for (const b of Object.values(boxes)) contentBottom = Math.max(contentBottom, b.y + b.h);
    H = Math.max(40, Math.ceil(contentBottom + m));
    for (const b of pages) b.page.height = H;
  }
  const bg = options.background ?? resolveColor(st.background);
  const out: RenderedPage[] = pages.map((b) => {
    const p = b.page;
    const badge =
      ctx.annotate && p.overflow
        ? `<g class="tmd-overflow"><rect x="${W - 112}" y="10" width="100" height="24" rx="12" fill="#fff4e6" stroke="#e8590c"/><text x="${W - 62}" y="27" text-anchor="middle" font-family="${esc(FAMILIES.sans)}" font-size="12" fill="#e8590c">overflow</text></g>`
        : '';
    p.svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="tmd-page" data-page="${p.index}" data-source-page="${p.sourcePage}">` +
      `<defs></defs>` +
      `<rect class="tmd-bg" width="${W}" height="${H}" fill="${esc(bg)}"/>` +
      `<g><g class="tmd-frames">${b.frames}</g><g class="tmd-flow">${b.flow}</g>` +
      `<g class="tmd-shapes">${b.shapes}</g><g class="tmd-connectors">${b.connectors}</g></g>${badge}</svg>`;
    if (options.ink) p.svg = p.svg.split('"#1e1e1e"').join(`"${esc(options.ink)}"`);
    if (options.fonts)
      for (const [fam, css] of Object.entries(options.fonts))
        if (css) p.svg = p.svg.split(`"${esc(FAMILIES[fam as 'hand'])}"`).join(`"${esc(css)}"`);
    return p;
  });

  return { doc, pages: out, boxes, diagnostics };
}

function pl(b: ShapeBox): Placed {
  return { kind: b.shape.kind, x: b.x, y: b.y, w: b.w, h: b.h };
}

/** Convenience: text -> SVG strings, one per page. */
export function renderSvg(text: string, options?: RenderOptions): string[] {
  return render(text, options).pages.map((p) => p.svg);
}
