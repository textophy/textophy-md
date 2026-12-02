// Text measuring, rich-text runs, wrapping and SVG <text> output.
import { Lexer, type Token, type Tokens } from 'marked';
import { safeHref } from './url.js';

export type Family = 'hand' | 'sans' | 'mono';

export interface Font {
  family: Family;
  size: number;
  bold?: boolean;
  italic?: boolean;
}

/** Width of text in px. The browser passes a canvas measurer; Node uses estimate(). */
export type Measure = (text: string, font: Font) => number;

export const FAMILIES: Record<Family, string> = {
  hand: "Kalam, 'Comic Sans MS', 'Segoe Print', cursive",
  sans: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
};

// Average glyph widths in em, by class. Close enough for layout in Node and
// tests; the editor measures with the real fonts.
const NARROW = new Set("ijl.,;:'|!()[]{}`ft");
const WIDE = new Set('mwMW@%');
export const estimate: Measure = (text, font) => {
  if (font.family === 'mono') return text.length * font.size * 0.6;
  let em = 0;
  for (const ch of text) {
    if (ch === ' ') em += 0.28;
    else if (NARROW.has(ch)) em += 0.3;
    else if (WIDE.has(ch)) em += 0.86;
    else if (ch >= 'A' && ch <= 'Z') em += 0.66;
    else if (ch >= '0' && ch <= '9') em += 0.56;
    else if (ch.charCodeAt(0) > 0x2e80) em += 1; // CJK, emoji
    else em += 0.52;
  }
  const k = (font.family === 'hand' ? 1.08 : 1) * (font.bold ? 1.06 : 1);
  return em * font.size * k;
};

/** Measures with the browser's fonts. Pass the same `fonts` you give render(). */
export function canvasMeasure(fonts: Partial<Record<Family, string>> = {}): Measure {
  const cache = new Map<string, number>();
  const ctx = document.createElement('canvas').getContext('2d')!;
  return (text, font) => {
    const css = `${font.italic ? 'italic ' : ''}${font.bold ? 700 : 400} ${font.size}px ${fonts[font.family] ?? FAMILIES[font.family]}`;
    const key = css + '\u0000' + text;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = css;
      w = ctx.measureText(text).width;
      if (cache.size > 20000) cache.clear();
      cache.set(key, w);
    }
    return w;
  };
}

export interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  href?: string;
  color?: string;
}

export interface Run extends RunStyle {
  text: string;
}

/** Inline Markdown -> runs. "\n" in a run is a hard break. */
export function inlineRuns(src: string): Run[] {
  return tokensToRuns(Lexer.lexInline(src), {});
}

export function tokensToRuns(tokens: Token[] | undefined, st: RunStyle): Run[] {
  const out: Run[] = [];
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'strong':
        out.push(...tokensToRuns((t as Tokens.Strong).tokens, { ...st, bold: true }));
        break;
      case 'em':
        out.push(...tokensToRuns((t as Tokens.Em).tokens, { ...st, italic: true }));
        break;
      case 'del':
        out.push(...tokensToRuns((t as Tokens.Del).tokens, { ...st, strike: true }));
        break;
      case 'codespan':
        out.push({ ...st, code: true, text: decode((t as Tokens.Codespan).text) });
        break;
      case 'link':
        out.push(...tokensToRuns((t as Tokens.Link).tokens, { ...st, href: safeHref((t as Tokens.Link).href) }));
        break;
      case 'image':
        out.push({ ...st, text: `[${(t as Tokens.Image).text || 'image'}]` });
        break;
      case 'checkbox':
        break;
      case 'br':
        out.push({ ...st, text: '\n' });
        break;
      case 'html':
        if (/^<br\s*\/?>$/i.test(t.raw)) out.push({ ...st, text: '\n' });
        else if (!t.raw.startsWith('<!--')) out.push({ ...st, text: t.raw.replace(/<[^>]*>/g, '') });
        break;
      case 'text':
      case 'escape': {
        const tt = t as Tokens.Text;
        if (tt.tokens && tt.tokens.length) out.push(...tokensToRuns(tt.tokens, st));
        else out.push({ ...st, text: decode(tt.text) });
        break;
      }
      default:
        if ('text' in t && typeof t.text === 'string') out.push({ ...st, text: decode(t.text) });
    }
  }
  return out;
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export interface Seg extends RunStyle {
  text: string;
  w: number;
}
export interface TextLine {
  segs: Seg[];
  w: number;
}

export function runFont(base: Font, r: RunStyle): Font {
  return {
    family: r.code ? 'mono' : base.family,
    size: r.code ? Math.round(base.size * 0.9) : base.size,
    bold: base.bold || r.bold,
    italic: r.italic,
  };
}

/** Greedy word wrap of runs into lines no wider than maxW. */
export function wrap(runs: Run[], base: Font, maxW: number, measure: Measure): TextLine[] {
  const lines: TextLine[] = [];
  let cur: Seg[] = [];
  let curW = 0;
  const push = () => {
    // drop trailing spaces
    while (cur.length && /^\s+$/.test(cur[cur.length - 1].text)) {
      curW -= cur[cur.length - 1].w;
      cur.pop();
    }
    lines.push({ segs: merge(cur), w: Math.max(0, curW) });
    cur = [];
    curW = 0;
  };
  for (const r of runs) {
    const f = runFont(base, r);
    const parts = r.text.split(/(\n| +)/);
    for (const piece of parts) {
      if (piece === '') continue;
      if (piece === '\n') {
        push();
        continue;
      }
      const isSpace = /^ +$/.test(piece);
      if (isSpace && cur.length === 0) continue;
      let w = measure(piece, f);
      if (!isSpace && curW + w > maxW && cur.length > 0) push();
      if (!isSpace && w > maxW) {
        // Break a long word by characters.
        let chunk = '';
        for (const ch of piece) {
          const cw = measure(chunk + ch, f);
          if (cw > maxW - curW && chunk) {
            cur.push({ ...style(r), text: chunk, w: measure(chunk, f) });
            curW += measure(chunk, f);
            push();
            chunk = ch;
          } else chunk += ch;
        }
        w = measure(chunk, f);
        cur.push({ ...style(r), text: chunk, w });
        curW += w;
        continue;
      }
      cur.push({ ...style(r), text: piece, w });
      curW += w;
    }
  }
  if (cur.length || lines.length === 0) push();
  return lines;
}

function style(r: Run): RunStyle {
  const { text: _t, ...s } = r;
  return s;
}

function same(a: RunStyle, b: RunStyle) {
  return a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.strike === b.strike && a.href === b.href && a.color === b.color;
}

function merge(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && same(last, s)) {
      last.text += s.text;
      last.w += s.w;
    } else out.push({ ...s });
  }
  return out;
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** SVG for wrapped lines. align: where x is (start of line, or its center). */
export function textSvg(
  lines: TextLine[],
  x: number,
  y: number,
  base: Font,
  lineH: number,
  opts: { align?: 'start' | 'middle'; color?: string; linkColor?: string } = {},
): string {
  const anchor = opts.align ?? 'start';
  const color = opts.color ?? '#1e1e1e';
  let out = '';
  lines.forEach((ln, i) => {
    if (!ln.segs.length) return;
    // baseline ≈ top + (lineH + size*0.7)/2
    const by = y + i * lineH + (lineH + base.size * 0.7) / 2;
    let inner = '';
    for (const s of ln.segs) {
      const f = runFont(base, s);
      const attrs: string[] = [];
      if (s.code || f.family !== base.family) attrs.push(`font-family="${esc(FAMILIES[f.family])}"`);
      if (f.size !== base.size) attrs.push(`font-size="${f.size}"`);
      if (s.bold && !base.bold) attrs.push('font-weight="700"');
      if (s.italic) attrs.push('font-style="italic"');
      if (s.strike) attrs.push('text-decoration="line-through"');
      if (s.href) attrs.push(`fill="${opts.linkColor ?? '#1971c2'}" text-decoration="underline"`);
      else if (s.color) attrs.push(`fill="${esc(s.color)}"`);
      const span = `<tspan${attrs.length ? ' ' + attrs.join(' ') : ''}>${esc(s.text)}</tspan>`;
      inner += s.href ? `<a href="${esc(s.href)}" target="_blank" rel="noopener">${span}</a>` : span;
    }
    out +=
      `<text x="${r1(x)}" y="${r1(by)}" text-anchor="${anchor}" font-family="${esc(FAMILIES[base.family])}"` +
      ` font-size="${base.size}"${base.bold ? ' font-weight="700"' : ''} fill="${color}" xml:space="preserve">${inner}</text>`;
  });
  return out;
}

export function r1(n: number): string {
  return String(Math.round(n * 10) / 10);
}
