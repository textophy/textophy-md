// Connector routing and drawing: straight or elbow, arrowheads, labels.
import type { Connector, ShapeKind } from './ast.js';
import type { Ctx } from './ctx.js';
import { gen, hash, roughPaths, type Box, type Paint } from './shapes.js';
import { esc, inlineRuns, r1, textSvg, wrap, type Font } from './text.js';
import { colorPair } from './vocab.js';

export interface Placed extends Box {
  kind: ShapeKind;
}

type P = { x: number; y: number };

const center = (b: Box): P => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Where the line from the center of b toward `to` leaves b's outline. */
export function edgePoint(b: Placed, to: P, gap = 6): P {
  const c = center(b);
  const dx = to.x - c.x,
    dy = to.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const hw = b.w / 2,
    hh = b.h / 2;
  let t: number;
  if (b.kind === 'circle') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (b.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  const len = Math.hypot(dx, dy);
  const k = t + gap / len;
  return { x: c.x + dx * k, y: c.y + dy * k };
}

/** The route of one segment from a to b, as points. */
export function route(a: Placed, b: Placed, elbow: boolean): P[] {
  const ca = center(a),
    cb = center(b);
  if (!elbow) return [edgePoint(a, cb), edgePoint(b, ca)];
  const dx = cb.x - ca.x,
    dy = cb.y - ca.y;
  const g = 6;
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx < 0 && Math.abs(dy) < Math.min(a.h, b.h) / 2) {
      // Back along the same row: loop underneath, clear of the forward arrows.
      const y = Math.max(a.y + a.h, b.y + b.h) + 30;
      const sa2 = { x: ca.x, y: a.y + a.h + g };
      const sb2 = { x: cb.x, y: b.y + b.h + g };
      return [sa2, { x: sa2.x, y }, { x: sb2.x, y }, sb2];
    }
    const sa = { x: dx > 0 ? a.x + a.w + g : a.x - g, y: ca.y };
    const sb = { x: dx > 0 ? b.x - g : b.x + b.w + g, y: cb.y };
    if (Math.abs(sa.y - sb.y) < 1) return [sa, sb];
    const mx = (sa.x + sb.x) / 2;
    return [sa, { x: mx, y: sa.y }, { x: mx, y: sb.y }, sb];
  }
  if (dy < 0 && Math.abs(dx) > 1) {
    // Going back up past other rows: loop out around the side, never through shapes.
    const right = ca.x >= cb.x;
    const x = right ? Math.max(a.x + a.w, b.x + b.w) + 36 : Math.min(a.x, b.x) - 36;
    const sa2 = { x: right ? a.x + a.w + g : a.x - g, y: ca.y };
    const sb2 = { x: right ? b.x + b.w + g : b.x - g, y: cb.y };
    return [sa2, { x, y: sa2.y }, { x, y: sb2.y }, sb2];
  }
  const sa = { x: ca.x, y: dy > 0 ? a.y + a.h + g : a.y - g };
  const sb = { x: cb.x, y: dy > 0 ? b.y - g : b.y + b.h + g };
  if (Math.abs(sa.x - sb.x) < 1) return [sa, sb];
  const my = (sa.y + sb.y) / 2;
  return [sa, { x: sa.x, y: my }, { x: sb.x, y: my }, sb];
}

function head(tip: P, from: P, size = 14): [P, P, P] {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const spread = (26 * Math.PI) / 180;
  return [
    { x: tip.x - size * Math.cos(ang - spread), y: tip.y - size * Math.sin(ang - spread) },
    tip,
    { x: tip.x - size * Math.cos(ang + spread), y: tip.y - size * Math.sin(ang + spread) },
  ];
}

function midpoint(pts: P[]): P {
  if (pts.length === 4) return { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 };
  return { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: (pts[0].y + pts[pts.length - 1].y) / 2 };
}

export function drawSegment(
  c: Connector,
  seg: number,
  a: Placed,
  b: Placed,
  ctx: Ctx,
  extraClass = '',
  offset = 0,
): string {
  let pts = route(a, b, c.styles.includes('elbow'));
  let nx = 0,
    ny = 0;
  if (offset) {
    // Shift the whole segment sideways, so two arrows between one pair don't overlap.
    const dx = pts[pts.length - 1].x - pts[0].x,
      dy = pts[pts.length - 1].y - pts[0].y;
    const len = Math.hypot(dx, dy) || 1;
    nx = (-dy / len) * offset;
    ny = (dx / len) * offset;
    pts = pts.map((q) => ({ x: q.x + nx, y: q.y + ny }));
  }
  const stroke = c.color ? colorPair(c.color).stroke : extraClass ? '#e03131' : ctx.ink;
  const p: Paint = {
    stroke,
    fill: 'none',
    width: c.styles.includes('thick') ? 3 : 1.6,
    dash: c.styles.includes('dashed') || extraClass ? '10 8' : c.styles.includes('dotted') ? '2 6' : undefined,
    solid: false,
  };
  const seed = hash(c.refs.join(',') + ':' + seg);
  const sketch = ctx.style === 'sketch';
  const line = (q: P[]) =>
    sketch
      ? roughPaths(
          gen.linearPath(
            q.map((v) => [v.x, v.y] as [number, number]),
            { seed, roughness: 1, bowing: 1.2, stroke, strokeWidth: p.width, disableMultiStroke: !!p.dash },
          ),
          p,
        )
      : `<path d="M${q.map((v) => `${r1(v.x)} ${r1(v.y)}`).join(' L')}" fill="none" stroke="${stroke}" stroke-width="${p.width}"${p.dash ? ` stroke-dasharray="${p.dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;
  const solid = { ...p, dash: undefined };
  const headLine = (q: P[]) =>
    sketch
      ? roughPaths(gen.linearPath(q.map((v) => [v.x, v.y] as [number, number]), { seed: seed + 1, roughness: 0.6, stroke, strokeWidth: p.width }), solid)
      : `<path d="M${q.map((v) => `${r1(v.x)} ${r1(v.y)}`).join(' L')}" fill="none" stroke="${stroke}" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round"/>`;

  let out = line(pts);
  if (c.kind === 'arrow') {
    out += headLine(head(pts[pts.length - 1], pts[pts.length - 2]));
    if (c.styles.includes('both')) out += headLine(head(pts[0], pts[1]));
  }
  const label = c.labels[seg];
  if (label) {
    const f: Font = { family: sketch ? 'hand' : 'sans', size: Math.round(15 * ctx.scale) };
    const lines = wrap(inlineRuns(label), f, 160 * ctx.scale, ctx.measure);
    const lh = Math.round(19 * ctx.scale);
    const w = Math.max(...lines.map((l) => l.w)) + 10;
    const h = lines.length * lh + 4;
    const m0 = midpoint(pts);
    // Side-by-side arrows put their labels outside, away from each other.
    const k = offset ? (h / 2 + 4) / Math.hypot(nx, ny) : 0;
    let m = { x: m0.x + nx * k, y: m0.y + ny * k };
    // On a transparent page there is nothing to mask the line with, so the
    // label sits beside the line instead of on it: above, or right of a
    // vertical one.
    const clear = /^(transparent|none)$/i.test(ctx.background);
    if (clear && !offset) {
      const [a, b] = pts.length === 4 ? [pts[1], pts[2]] : [pts[0], pts[pts.length - 1]];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      let ux = -(b.y - a.y) / len,
        uy = (b.x - a.x) / len;
      if (uy > 0.01 || (Math.abs(uy) <= 0.01 && ux < 0)) [ux, uy] = [-ux, -uy];
      const d = (Math.abs(ux) * w + Math.abs(uy) * h) / 2 + 3;
      m = { x: m0.x + ux * d, y: m0.y + uy * d };
    }
    if (!clear) out += `<rect x="${r1(m.x - w / 2)}" y="${r1(m.y - h / 2)}" width="${r1(w)}" height="${r1(h)}" rx="4" fill="${esc(ctx.background)}"/>`;
    out += textSvg(lines, m.x, m.y - h / 2 + 2, f, lh, { align: 'middle', color: c.color ? stroke : clear ? ctx.ink : '#495057' });
  }
  const hit = `<path class="tmd-hit" d="M${pts.map((v) => `${r1(v.x)} ${r1(v.y)}`).join(' L')}" fill="none" stroke="transparent" stroke-width="14"/>`;
  return `<g class="tmd-connector${extraClass}" data-at="${c.span.start}" data-seg="${seg}">${hit}${out}</g>`;
}
