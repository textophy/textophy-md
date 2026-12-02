// Shape sizing and drawing (sketch style through rough.js, or clean SVG).
import rough from 'roughjs';
import type { Shape } from './ast.js';
import type { BookInfo, Ctx } from './ctx.js';
import { esc, inlineRuns, r1, textSvg, wrap, type Font, type TextLine } from './text.js';
import { PALETTE, colorPair, shade, tint } from './vocab.js';
import { safeHref, safeSrc } from './url.js';

const gen = rough.generator();

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShapeLayout {
  w: number;
  h: number;
  lines: TextLine[];
  font: Font;
  lh: number;
  /** For books: the cover's height (caption below it). */
  coverH?: number;
}

const BOOK_JACKETS = ['blue', 'teal', 'green', 'orange', 'red', 'purple', 'pink', 'gray'];

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2 ** 31 || 1;
}

function fontFor(s: Shape, ctx: Ctx): Font {
  const size = s.styles.includes('big') ? 28 : s.styles.includes('small') ? 14 : 18;
  return { family: ctx.style === 'sketch' ? 'hand' : 'sans', size: Math.round(size * ctx.scale), bold: s.kind === 'frame' };
}

/** Room for text inside a box of this size. */
function inner(kind: Shape['kind'], w: number, h: number): { w: number; h: number } {
  switch (kind) {
    case 'circle':
      return { w: w * 0.7 - 8, h: h * 0.7 - 4 };
    case 'diamond':
      return { w: w * 0.5 - 4, h: h * 0.5 };
    case 'text':
      return { w, h };
    case 'note':
      return { w: w - 28, h: h - 24 };
    case 'db':
      return { w: w - 24, h: h - 34 };
    default:
      return { w: w - 32, h: h - 16 };
  }
}

export function layoutShape(s: Shape, ctx: Ctx): ShapeLayout {
  let font = fontFor(s, ctx);
  const lhOf = (f: Font) => Math.round(f.size * 1.3);
  const runs = inlineRuns(s.text);
  const wrapAt = (w: number, f = font) => wrap(runs, f, Math.max(10, w), ctx.measure);

  if (s.kind === 'image') {
    const nat = s.src ? ctx.imageSize(s.src) : undefined;
    const ratio = nat ? nat.h / nat.w : 0.75;
    let w = s.size?.w ?? (nat ? Math.min(nat.w, 400) : 200);
    let h = s.size?.h ?? Math.round(w * ratio);
    return { w, h, lines: [], font, lh: lhOf(font) };
  }

  if (s.kind === 'book') {
    const coverW = s.size?.w ?? 100;
    const coverH = s.size?.h ?? Math.round(coverW * 1.5);
    const cf: Font = { family: font.family, size: 14 };
    const capW = Math.max(coverW + 20, 130);
    let lines = wrapAt(capW, cf);
    if (lines.length > 3) {
      lines = lines.slice(0, 3);
      ellipsis(lines[2], cf, capW, ctx);
    }
    const lh = 18;
    const w = Math.max(coverW, ...lines.map((l) => l.w));
    return { w, h: coverH + (s.text.trim() ? 8 + lines.length * lh : 0), lines, font: cf, lh, coverH };
  }

  if (s.kind === 'frame') {
    const tf: Font = { family: font.family, size: 15, bold: true };
    const w = s.size?.w ?? 320;
    const h = s.size?.h ?? 200;
    const lines = wrapAt(w - 24, tf).slice(0, 1);
    return { w, h, lines, font: tf, lh: 20 };
  }

  if (s.size && s.size.h !== undefined) {
    // Fixed box: wrap, shrink to 12 px, then cut with an ellipsis.
    const w = s.size.w,
      h = s.size.h;
    const room = inner(s.kind, w, h);
    let lines = wrapAt(room.w);
    while (lines.length * lhOf(font) > room.h && font.size > 12) {
      font = { ...font, size: font.size - 1 };
      lines = wrapAt(room.w);
    }
    const max = Math.max(1, Math.floor(room.h / lhOf(font)));
    if (lines.length > max) {
      lines = lines.slice(0, max);
      ellipsis(lines[max - 1], font, room.w, ctx);
      ctx.warn('text-cut', `The text of "${s.plain.slice(0, 30)}" doesn't fit in ~${w},${h}; it is cut.`, s.span);
    }
    return { w, h, lines, font, lh: lhOf(font) };
  }

  const lh = lhOf(font);
  const big = s.styles.includes('big');
  const maxText =
    s.size?.w !== undefined
      ? inner(s.kind, s.size.w, 1e6).w
      : s.kind === 'diamond'
        ? big ? 220 : 150
        : s.kind === 'circle'
          ? big ? 260 : 170
          : big ? 320 : 220;
  const lines = wrapAt(maxText);
  const tw = Math.max(...lines.map((l) => l.w), 10);
  const th = lines.length * lh;
  let w: number, h: number;
  switch (s.kind) {
    case 'circle':
      w = Math.max(80, tw * 1.42 + 24);
      h = Math.max(80, th * 1.42 + 24);
      if (w < h) w = h;
      break;
    case 'diamond':
      w = Math.max(120, tw * 2 + 24);
      h = Math.max(80, th * 2 + 24);
      break;
    case 'note':
      w = Math.max(150, tw + 32);
      h = Math.max(100, th + 32);
      break;
    case 'text':
      w = tw + 4;
      h = th;
      break;
    case 'db':
      w = Math.max(100, tw + 40);
      h = Math.max(80, th + 44);
      break;
    default:
      w = Math.max(100, tw + 40);
      h = Math.max(48, th + 24);
  }
  if (s.size?.w !== undefined) w = s.size.w;
  return { w: Math.round(w), h: Math.round(h), lines, font, lh };
}

function ellipsis(line: TextLine, f: Font, maxW: number, ctx: Ctx) {
  const last = line.segs[line.segs.length - 1];
  if (!last) return;
  while (last.text.length > 1 && ctx.measure(last.text + '…', f) + (line.w - last.w) > maxW) last.text = last.text.slice(0, -1);
  last.text = last.text.trimEnd() + '…';
}

// ---------------------------------------------------------------- drawing

export interface Paint {
  stroke: string;
  fill: string;
  width: number;
  dash?: string;
  solid: boolean;
}

export function paintFor(s: Shape): Paint {
  let { stroke, fill } = colorPair(s.color);
  if (s.kind === 'note' && !s.color) ({ stroke, fill } = { stroke: '#e8b100', fill: '#fff3bf' });
  if (s.kind === 'note') fill = s.color ? colorPair(s.color).fill : fill;
  if (s.kind === 'frame') {
    stroke = s.color ? stroke : '#868e96';
    fill = 'none';
  }
  const solidFill = s.styles.includes('fill');
  if (solidFill) fill = stroke;
  return {
    stroke,
    fill,
    width: s.styles.includes('thick') ? 3 : s.kind === 'frame' ? 1.2 : 1.6,
    dash: s.styles.includes('dashed') ? '10 8' : s.styles.includes('dotted') ? '2 6' : undefined,
    solid: solidFill || s.kind === 'note',
  };
}

type Drawable = ReturnType<typeof gen.rectangle>;

export function roughPaths(d: Drawable, p: Paint): string {
  return gen
    .toPaths(d)
    .map((pi) => {
      const isStroke = pi.fill === 'none' || !pi.fill;
      const dash = isStroke && p.dash && pi.stroke === p.stroke ? ` stroke-dasharray="${p.dash}"` : '';
      return `<path d="${pi.d}" stroke="${pi.stroke}" stroke-width="${pi.strokeWidth}" fill="${pi.fill ?? 'none'}"${dash} stroke-linecap="round" stroke-linejoin="round"/>`;
    })
    .join('');
}

function roughOpts(seed: number, p: Paint, fill = true) {
  return {
    seed,
    roughness: 1.1,
    bowing: 1,
    stroke: p.stroke,
    strokeWidth: p.width,
    fill: fill && p.fill !== 'none' ? p.fill : undefined,
    fillStyle: p.solid ? 'solid' : 'hachure',
    hachureGap: 5,
    hachureAngle: -41,
    fillWeight: 1,
    disableMultiStroke: !!p.dash,
    preserveVertices: false,
  };
}

function roundRectPath(b: Box, r: number): string {
  const { x, y, w, h } = b;
  return `M${x + r} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} L${x + r} ${y + h} Q${x} ${y + h} ${x} ${y + h - r} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} Z`;
}

function cleanEl(tag: string, attrs: Record<string, string | number>, p: Paint, fill = true): string {
  const a = Object.entries(attrs)
    .map(([k, v]) => `${k}="${typeof v === 'number' ? r1(v) : v}"`)
    .join(' ');
  return `<${tag} ${a} fill="${fill ? p.fill : 'none'}" stroke="${p.stroke}" stroke-width="${p.width}"${p.dash ? ` stroke-dasharray="${p.dash}"` : ''}/>`;
}

/** The outline (and fill) of a shape kind in a box. */
export function outline(kind: Shape['kind'], b: Box, p: Paint, seed: number, ctx: Ctx): string {
  const sketch = ctx.style === 'sketch';
  const o = roughOpts(seed, p);
  switch (kind) {
    case 'text':
    case 'image':
      return '';
    case 'box':
    case 'frame':
      return sketch ? roughPaths(gen.rectangle(b.x, b.y, b.w, b.h, o), p) : cleanEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: kind === 'frame' ? 6 : 3 }, p);
    case 'round': {
      const r = Math.min(18, b.w / 4, b.h / 3);
      return sketch ? roughPaths(gen.path(roundRectPath(b, r), o), p) : cleanEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: r }, p);
    }
    case 'circle':
      return sketch
        ? roughPaths(gen.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w, b.h, o), p)
        : cleanEl('ellipse', { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2 }, p);
    case 'diamond': {
      const pts: [number, number][] = [
        [b.x + b.w / 2, b.y],
        [b.x + b.w, b.y + b.h / 2],
        [b.x + b.w / 2, b.y + b.h],
        [b.x, b.y + b.h / 2],
      ];
      return sketch
        ? roughPaths(gen.polygon(pts, o), p)
        : cleanEl('polygon', { points: pts.map((q) => q.map(r1).join(',')).join(' ') }, p);
    }
    case 'note': {
      const f = Math.min(18, b.w / 6, b.h / 5);
      const d = `M${b.x} ${b.y} L${b.x + b.w} ${b.y} L${b.x + b.w} ${b.y + b.h - f} L${b.x + b.w - f} ${b.y + b.h} L${b.x} ${b.y + b.h} Z`;
      const fold = `M${b.x + b.w} ${b.y + b.h - f} L${b.x + b.w - f} ${b.y + b.h - f} L${b.x + b.w - f} ${b.y + b.h}`;
      const shadow = `<path d="${d}" transform="translate(3 4)" fill="#000" opacity="0.06"/>`;
      return (
        shadow +
        (sketch
          ? roughPaths(gen.path(d, { ...o, roughness: 0.8 }), p) + roughPaths(gen.path(fold, { ...o, fill: undefined, roughness: 0.6 }), p)
          : cleanEl('path', { d }, p) + cleanEl('path', { d: fold }, p, false))
      );
    }
    case 'db': {
      const ry = Math.min(12, b.h / 6);
      const { x, y, w, h } = b;
      const body = `M${x} ${y + ry} L${x} ${y + h - ry} A${w / 2} ${ry} 0 0 0 ${x + w} ${y + h - ry} L${x + w} ${y + ry}`;
      const bodyFill = `${body} A${w / 2} ${ry} 0 0 0 ${x} ${y + ry} Z`;
      if (sketch)
        return (
          roughPaths(gen.path(bodyFill, { ...o, stroke: 'none' }), { ...p, stroke: 'none' }) +
          roughPaths(gen.path(body, { ...o, fill: undefined }), p) +
          roughPaths(gen.ellipse(x + w / 2, y + ry, w, ry * 2, o), p)
        );
      return (
        cleanEl('path', { d: bodyFill }, { ...p, stroke: 'none' }) +
        cleanEl('path', { d: body }, p, false) +
        cleanEl('ellipse', { cx: x + w / 2, cy: y + ry, rx: w / 2, ry }, p)
      );
    }
    case 'book':
      return '';
  }
}

export function bookInfo(s: Shape, ctx: Ctx): BookInfo {
  const custom = ctx.resolveBook?.(s);
  if (custom) return custom;
  const t = s.href?.trim() ?? '';
  let m: RegExpExecArray | null;
  if ((m = /^isbn:\s*([\dXx-]+)$/i.exec(t))) {
    const isbn = m[1].replace(/-/g, '');
    return { cover: `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`, href: `https://openlibrary.org/isbn/${isbn}` };
  }
  if ((m = /^olid:\s*(OL\w+)$/i.exec(t))) {
    return { cover: `https://covers.openlibrary.org/b/olid/${m[1]}-M.jpg?default=false`, href: `https://openlibrary.org/books/${m[1]}` };
  }
  if ((m = /^cover:\s*(\S+)$/i.exec(t))) {
    const src = safeSrc(m[1]);
    return { cover: src ? ctx.resolveSrc(src) : undefined };
  }
  return { href: safeHref(t) };
}

/** SVG for a shape at a box (text included). */
export function drawShape(s: Shape, b: Box, L: ShapeLayout, ctx: Ctx): string {
  const p = paintFor(s);
  const seed = hash(s.id);
  let textColor = s.styles.includes('fill') ? '#ffffff' : s.color && s.kind !== 'note' ? p.stroke : ctx.ink;
  if (ctx.dark && /^#/.test(p.stroke)) {
    // On dark paper the light tints would glare and hide the words.
    if (p.fill !== 'none' && !s.styles.includes('fill')) p.fill = shade(p.stroke, 0.62);
    if (s.color && !s.styles.includes('fill') && s.kind !== 'note') textColor = tint(p.stroke, 0.4);
  }
  let out = '';
  let href = safeHref(s.href);

  if (s.kind === 'image') {
    const src = safeSrc(s.src);
    if (src) out += `<image href="${esc(ctx.resolveSrc(src))}" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}" preserveAspectRatio="xMidYMid meet"><title>${esc(s.text)}</title></image>`;
    if (s.color || s.styles.some((x) => x === 'dashed' || x === 'dotted' || x === 'thick'))
      out += outline('box', b, { ...p, fill: 'none' }, seed, ctx);
  } else if (s.kind === 'book') {
    const info = bookInfo(s, ctx);
    href = safeHref(info.href);
    const cw = s.size?.w ?? 100;
    const ch = L.coverH ?? 150;
    const cb = { x: b.x + (b.w - cw) / 2, y: b.y, w: cw, h: ch };
    const jacket = PALETTE[s.color ?? ''] ?? (s.color ? colorPair(s.color) : PALETTE[BOOK_JACKETS[seed % BOOK_JACKETS.length]]);
    const jp: Paint = { stroke: jacket.stroke, fill: jacket.stroke, width: 1.4, solid: true };
    out += `<path d="M${cb.x + 4} ${cb.y + 5} h${cw} v${ch} h-${cw} Z" fill="#000" opacity="0.08"/>`;
    out +=
      ctx.style === 'sketch'
        ? roughPaths(gen.rectangle(cb.x, cb.y, cw, ch, { ...roughOpts(seed, jp), roughness: 0.6 }), jp)
        : cleanEl('rect', { x: cb.x, y: cb.y, width: cw, height: ch, rx: 2 }, jp);
    out += `<line x1="${r1(cb.x + 9)}" y1="${r1(cb.y + 2)}" x2="${r1(cb.x + 9)}" y2="${r1(cb.y + ch - 2)}" stroke="#fff" stroke-opacity="0.35" stroke-width="2"/>`;
    // Title on the jacket (from the text before " by ").
    const title = s.text.split(/\s+by\s+/i)[0];
    const tf: Font = { family: ctx.style === 'sketch' ? 'hand' : 'sans', size: Math.max(11, Math.round(cw / 7)), bold: true };
    let tl = wrap(inlineRuns(title), tf, cw - 24, ctx.measure);
    const tlh = Math.round(tf.size * 1.25);
    const maxL = Math.max(1, Math.floor((ch - 24) / tlh));
    if (tl.length > maxL) {
      tl = tl.slice(0, maxL);
      ellipsis(tl[maxL - 1], tf, cw - 24, ctx);
    }
    out += textSvg(tl, cb.x + cw / 2 + 4, cb.y + 18, tf, tlh, { align: 'middle', color: '#ffffff', linkColor: '#ffffff' });
    const cover = safeSrc(info.cover);
    if (cover) {
      out += `<image href="${esc(cover)}" x="${r1(cb.x)}" y="${r1(cb.y)}" width="${cw}" height="${ch}" preserveAspectRatio="xMidYMid slice"><title>${esc(s.plain)}</title></image>`;
    }
    if (s.text.trim()) out += textSvg(L.lines, b.x + b.w / 2, b.y + ch + 8, L.font, L.lh, { align: 'middle', color: ctx.ink });
  } else if (s.kind === 'frame') {
    out += outline('frame', b, p, seed, ctx);
    out += textSvg(L.lines, b.x + 12, b.y + 8, L.font, L.lh, { color: s.color ? p.stroke : '#495057' });
  } else {
    out += outline(s.kind, b, p, seed, ctx);
    const th = L.lines.length * L.lh;
    let cy = b.y + b.h / 2;
    if (s.kind === 'db') cy += Math.min(12, b.h / 6) / 2;
    out += textSvg(L.lines, b.x + b.w / 2, cy - th / 2, L.font, L.lh, { align: 'middle', color: textColor });
  }

  const linked = href ? ` data-href="${esc(href)}"` : '';
  const g = `<g class="tmd-shape" data-id="${esc(s.id)}" data-kind="${s.kind}" data-x="${r1(b.x)}" data-y="${r1(b.y)}" data-w="${r1(b.w)}" data-h="${r1(b.h)}"${linked}>${out}</g>`;
  return href ? `<a href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}>${g}</a>` : g;
}

export { gen };
