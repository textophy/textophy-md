// Markdown blocks -> flow units (height + draw function), with wrapping.
import { Lexer, type Token, type Tokens } from 'marked';
import type { MarkdownBlock } from './ast.js';
import type { Ctx } from './ctx.js';
import { FAMILIES, esc, r1, tokensToRuns, wrap, textSvg, type Font, type Run } from './text.js';
import { safeSrc } from './url.js';

export interface Unit {
  h: number;
  kind: 'heading' | 'block' | 'row';
  draw: (x: number, y: number) => string;
  /** Source offsets this unit came from (for click-to-source). */
  src?: { start: number; end: number };
}

const BODY = 16;
const BODY_LH = 25;
const HEAD = [0, 34, 28, 23, 20, 18, 16];

export function markdownUnits(block: MarkdownBlock, width: number, ctx: Ctx): Unit[] {
  const tokens = new Lexer({ gfm: true }).lex(block.source);
  const units: Unit[] = [];
  let off = block.span.start;
  for (const t of tokens) {
    const src = { start: off, end: off + t.raw.length };
    off += t.raw.length;
    const u = layoutToken(t, width, ctx);
    if (u) units.push({ ...u, src });
  }
  return units;
}

type Laid = { h: number; kind: Unit['kind']; draw: (x: number, y: number) => string };

function layoutToken(t: Token, width: number, ctx: Ctx, color?: string): Laid | null {
  switch (t.type) {
    case 'space':
    case 'def':
      return null;
    case 'heading': {
      const h = t as Tokens.Heading;
      const size = Math.round((HEAD[h.depth] ?? 16) * ctx.scale);
      const font: Font = { family: ctx.head, size, bold: true };
      return richText(tokensToRuns(h.tokens, {}), font, Math.round(size * 1.3), width, ctx, 'heading', color);
    }
    case 'paragraph': {
      const p = t as Tokens.Paragraph;
      const only = p.tokens.filter((x) => !(x.type === 'text' && !x.raw.trim()));
      if (only.length === 1 && only[0].type === 'image') return imageBlock(only[0] as Tokens.Image, width, ctx);
      return richText(tokensToRuns(p.tokens, {}), { family: ctx.body, size: Math.round(BODY * ctx.scale) }, Math.round(BODY_LH * ctx.scale), width, ctx, 'block', color);
    }
    case 'text': {
      const tt = t as Tokens.Text;
      const runs = tt.tokens ? tokensToRuns(tt.tokens, {}) : [{ text: tt.text }];
      return richText(runs, { family: ctx.body, size: Math.round(BODY * ctx.scale) }, Math.round(BODY_LH * ctx.scale), width, ctx, 'block', color);
    }
    case 'html': {
      if (/^\s*<!--/.test(t.raw)) return null;
      const text = t.raw.replace(/<[^>]*>/g, '').trim();
      if (!text) return null;
      return richText([{ text }], { family: ctx.body, size: Math.round(BODY * ctx.scale) }, Math.round(BODY_LH * ctx.scale), width, ctx, 'block', color);
    }
    case 'hr':
      return {
        h: 17,
        kind: 'block',
        draw: (x, y) => `<line x1="${x}" y1="${y + 8}" x2="${x + width}" y2="${y + 8}" stroke="#ced4da" stroke-width="1.5"/>`,
      };
    case 'blockquote': {
      const bq = t as Tokens.Blockquote;
      const inner = stack(bq.tokens, width - 20, ctx, '#495057');
      return {
        h: inner.h,
        kind: 'block',
        draw: (x, y) =>
          `<line x1="${x + 3}" y1="${y}" x2="${x + 3}" y2="${y + inner.h}" stroke="#adb5bd" stroke-width="4" stroke-linecap="round"/>` +
          inner.draw(x + 20, y),
      };
    }
    case 'code':
      return codeBlock(t as Tokens.Code, width, ctx);
    case 'list':
      return list(t as Tokens.List, width, ctx, color);
    case 'table':
      return table(t as Tokens.Table, width, ctx);
    default:
      if ('text' in t && typeof t.text === 'string' && t.text.trim())
        return richText([{ text: t.text }], { family: ctx.body, size: Math.round(BODY * ctx.scale) }, Math.round(BODY_LH * ctx.scale), width, ctx, 'block', color);
      return null;
  }
}

function richText(runs: Run[], font: Font, lh: number, width: number, ctx: Ctx, kind: Unit['kind'], color?: string): Laid {
  const lines = wrap(runs, font, width, ctx.measure);
  return {
    h: lines.length * lh,
    kind,
    draw: (x, y) => textSvg(lines, x, y, font, lh, { color: color ?? ctx.ink }),
  };
}

/** Child block tokens stacked with small gaps (list items, quotes). */
function stack(tokens: Token[], width: number, ctx: Ctx, color?: string): Laid {
  const parts: Laid[] = [];
  for (const t of tokens) {
    const u = layoutToken(t, width, ctx, color);
    if (u) parts.push(u);
  }
  const gap = 8;
  const h = parts.reduce((a, p) => a + p.h, 0) + Math.max(0, parts.length - 1) * gap;
  return {
    h,
    kind: 'block',
    draw: (x, y) => {
      let out = '';
      let yy = y;
      for (const p of parts) {
        out += p.draw(x, yy);
        yy += p.h + gap;
      }
      return out;
    },
  };
}

function list(l: Tokens.List, width: number, ctx: Ctx, color?: string): Laid {
  const indent = Math.round(26 * ctx.scale);
  const LH = Math.round(BODY_LH * ctx.scale);
  const items = l.items.map((it, i) => {
    const toks = it.tokens.filter((x) => x.type !== 'checkbox');
    const body = stack(toks, width - indent, ctx, color);
    const start = typeof l.start === 'number' ? l.start : 1;
    return { it, body, n: start + i };
  });
  const gap = l.loose ? 10 : 4;
  const h = items.reduce((a, p) => a + Math.max(p.body.h, LH), 0) + Math.max(0, items.length - 1) * gap;
  return {
    h,
    kind: 'block',
    draw: (x, y) => {
      let out = '';
      let yy = y;
      for (const { it, body, n } of items) {
        const mid = yy + LH / 2;
        if (it.task) {
          const s = 13;
          out += `<rect x="${x + 2}" y="${r1(mid - s / 2)}" width="${s}" height="${s}" rx="3" fill="${it.checked ? '#2f9e44' : 'none'}" stroke="${it.checked ? '#2f9e44' : '#868e96'}" stroke-width="1.5"/>`;
          if (it.checked)
            out += `<path d="M${x + 5} ${r1(mid)} l3 3 l5 -6" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
        } else if (l.ordered) {
          out += `<text x="${x + 18}" y="${r1(mid + 5.5)}" text-anchor="end" font-family="${esc(FAMILIES[ctx.body])}" font-size="${Math.round(BODY * ctx.scale)}" fill="#868e96">${n}.</text>`;
        } else {
          out += `<circle cx="${x + 8}" cy="${r1(mid)}" r="3" fill="${color ?? ctx.ink}"/>`;
        }
        out += body.draw(x + indent, yy);
        yy += Math.max(body.h, LH) + gap;
      }
      return out;
    },
  };
}

function codeBlock(c: Tokens.Code, width: number, ctx: Ctx): Laid {
  const size = 14,
    lh = 20,
    pad = 12;
  const font: Font = { family: 'mono', size };
  const perLine = Math.max(8, Math.floor((width - pad * 2) / ctx.measure('M', font)));
  const lines: string[] = [];
  for (const l of c.text.split('\n')) {
    if (l.length <= perLine) lines.push(l);
    else for (let i = 0; i < l.length; i += perLine) lines.push(l.slice(i, i + perLine));
  }
  const h = lines.length * lh + pad * 2;
  return {
    h,
    kind: 'block',
    draw: (x, y) =>
      `<rect x="${x}" y="${y}" width="${width}" height="${h}" rx="8" fill="#f1f3f5"/>` +
      textSvg(
        lines.map((t) => ({ segs: [{ text: t, w: 0 }], w: 0 })),
        x + pad,
        y + pad,
        font,
        lh,
        { color: '#343a40' },
      ),
  };
}

function imageBlock(img: Tokens.Image, width: number, ctx: Ctx): Laid {
  const nat = ctx.imageSize(img.href);
  let w: number, h: number;
  if (nat) {
    w = Math.min(nat.w, width);
    h = (w * nat.h) / nat.w;
  } else {
    w = Math.min(width, 480);
    h = Math.round(w * 0.6);
  }
  return {
    h,
    kind: 'block',
    draw: (x, y) => {
      const xx = x + (width - w) / 2;
      return (
        (nat ? '' : `<rect x="${r1(xx)}" y="${y}" width="${r1(w)}" height="${r1(h)}" fill="#f1f3f5" stroke="#ced4da" stroke-dasharray="6 6"/>`) +
        (safeSrc(img.href) ? `<image href="${esc(ctx.resolveSrc(img.href))}" x="${r1(xx)}" y="${y}" width="${r1(w)}" height="${r1(h)}" preserveAspectRatio="xMidYMid meet"><title>${esc(img.text)}</title></image>` : '')
      );
    },
  };
}

function table(t: Tokens.Table, width: number, ctx: Ctx): Laid {
  const size = 15,
    lh = 22,
    padX = 10,
    padY = 7;
  const cols = t.header.length;
  const head: Font = { family: ctx.body, size, bold: true };
  const body: Font = { family: ctx.body, size };
  const cellRuns = (c: Tokens.TableCell) => tokensToRuns(c.tokens, {});
  // Natural (one-line) width of each column.
  const nat = new Array(cols).fill(40);
  // +6: room for the browser's real glyph widths when measured by estimate().
  const one = (runs: Run[], f: Font) => (wrap(runs, f, 1e6, ctx.measure)[0]?.w ?? 0) + 6;
  t.header.forEach((c, i) => (nat[i] = Math.max(nat[i], one(cellRuns(c), head) + padX * 2)));
  for (const row of t.rows) row.forEach((c, i) => i < cols && (nat[i] = Math.max(nat[i], one(cellRuns(c), body) + padX * 2)));
  let total = nat.reduce((a, b) => a + b, 0);
  let widths = nat.slice();
  if (total > width) {
    // Shrink the wide columns first, never below 70 px.
    const min = Math.min(70, width / cols);
    widths = nat.map((n) => Math.max(min, (n * width) / total));
    const sum = widths.reduce((a, b) => a + b, 0);
    widths = widths.map((w) => (w * width) / sum);
    total = width;
  }
  const layoutRow = (cells: Tokens.TableCell[], f: Font) => {
    const ls = widths.map((w, i) => (cells[i] ? wrap(cellRuns(cells[i]), f, w - padX * 2, ctx.measure) : []));
    const h = Math.max(1, ...ls.map((l) => l.length)) * lh + padY * 2;
    return { ls, h };
  };
  const rows = [layoutRow(t.header, head), ...t.rows.map((r) => layoutRow(r, body))];
  const h = rows.reduce((a, r) => a + r.h, 0);
  return {
    h,
    kind: 'block',
    draw: (x, y) => {
      let out = `<rect x="${x}" y="${y}" width="${r1(total)}" height="${r1(rows[0].h)}" fill="#f1f3f5"/>`;
      let yy = y;
      rows.forEach((r, ri) => {
        let xx = x;
        r.ls.forEach((ls, ci) => {
          const al = t.align[ci];
          const w = widths[ci];
          const tx = al === 'center' ? xx + w / 2 : al === 'right' ? xx + w - padX : xx + padX;
          const anchor = al === 'center' ? 'middle' : al === 'right' ? 'end' : 'start';
          out += textSvg(ls, tx, yy + padY, ri === 0 ? head : body, lh, { align: anchor as 'start', color: ctx.ink });
          xx += w;
        });
        yy += r.h;
        out += `<line x1="${x}" y1="${r1(yy)}" x2="${r1(x + total)}" y2="${r1(yy)}" stroke="${ri === 0 ? '#adb5bd' : '#dee2e6'}" stroke-width="1"/>`;
      });
      out += `<rect x="${x}" y="${y}" width="${r1(total)}" height="${r1(h)}" fill="none" stroke="#adb5bd" stroke-width="1" rx="2"/>`;
      let xx = x;
      for (let i = 0; i < cols - 1; i++) {
        xx += widths[i];
        out += `<line x1="${r1(xx)}" y1="${y}" x2="${r1(xx)}" y2="${r1(y + h)}" stroke="#dee2e6" stroke-width="1"/>`;
      }
      return out;
    },
  };
}

