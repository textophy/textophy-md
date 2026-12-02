import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '../src/index.js';

describe('render', () => {
  it('draws one svg per page at the page size', () => {
    const r = render('---\npage: 800x600\n---\n\n# Hi\n\n---\n\n[A]!box');
    expect(r.pages).toHaveLength(2);
    expect(r.pages[0].svg).toMatch(/^<svg [^>]*width="800" height="600"/);
  });
  it('lays out a row centered, and records boxes', () => {
    const r = render('---\npage: 800x600\nmargin: 50\n---\n[A]!box [B]!box');
    const a = r.boxes['a'],
      b = r.boxes['b'];
    expect(a.y).toBe(b.y);
    expect(a.x + (b.x + b.w - a.x) / 2).toBeCloseTo(400, 0);
    expect(a.flow).toBe(true);
  });
  it('stacks rows top to bottom with arrow room', () => {
    const r = render('[A]!box\n[B]!box');
    expect(r.boxes['b'].y - (r.boxes['a'].y + r.boxes['a'].h)).toBe(56);
  });
  it('places @x,y shapes exactly and outside the flow', () => {
    const r = render('[A]!box@100,200~150,80\n[B]!box');
    expect(r.boxes['a']).toMatchObject({ x: 100, y: 200, w: 150, h: 80, flow: false });
    expect(r.boxes['b'].y).toBe(48);
  });
  it('moves overflowing flow to a continuation page', () => {
    const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} with some words in it.`).join('\n\n');
    const r = render('---\npage: A5\n---\n' + long);
    expect(r.pages.length).toBeGreaterThan(1);
    expect(r.pages[1].overflow).toBe(true);
    expect(r.diagnostics.map((d) => d.code)).toContain('overflow');
  });
  it('warns about shapes off the page and cut text', () => {
    const r = render('[A]!box@760,10\n[A very long text that will not fit in this tiny box at all]!box@10,10~60,30');
    const c = r.diagnostics.map((d) => d.code);
    expect(c).toContain('off-page');
    expect(c).toContain('text-cut');
  });
  it('draws connectors, labels and ghosts', () => {
    const r = render('[A]!box [B]!box\n[A, B]!arrow "go"\n[A, Nope]!arrow', { annotate: true });
    expect(r.pages[0].svg).toContain('tmd-connector');
    expect(r.pages[0].svg).toContain('>go</tspan>');
    expect(r.pages[0].svg).toContain('tmd-ghost-shape');
  });
  it('renders markdown: lists, tables, code, quotes, images, links', () => {
    const r = render('# H\n\n- one\n- [x] done\n\n1. a\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n```\ncode\n```\n\n> quote\n\n![alt](x.png)\n\n[link](https://x.y)');
    const svg = r.pages[0].svg;
    for (const s of ['>H<', '>one<', '>code<', '>quote<', 'href="x.png"', 'href="https://x.y"', '>a<']) expect(svg).toContain(s);
  });
  it('book covers come from Open Library, or are drawn', () => {
    const svg = render('[Dune by Frank Herbert](isbn:978-0441013593)!book [Mine]!book!teal').pages[0].svg;
    expect(svg).toContain('covers.openlibrary.org/b/isbn/9780441013593-M.jpg');
    expect(svg).toContain('>Mine<');
  });
  it('escapes text into the svg', () => {
    expect(render('[<script>]!box').pages[0].svg).not.toContain('<script>');
    expect(render('[x](javascript:alert)!box').pages[0].svg).toBeDefined();
  });
  it('is deterministic', () => {
    const src = readFileSync('examples/02-flowchart.md', 'utf8');
    expect(render(src).pages[0].svg).toBe(render(src).pages[0].svg);
  });
  it('renders every example without errors', () => {
    for (const f of readdirSync('examples').filter((f) => f.endsWith('.md'))) {
      const r = render(readFileSync(`examples/${f}`, 'utf8'));
      expect(r.diagnostics.filter((d) => d.severity === 'error'), f).toEqual([]);
    }
  });
});

describe('rows', () => {
  it('closes gaps before wrapping', () => {
    const r = render('[Long novel]!box [Short stories]!box [Science book]!box [Essays]!box');
    const ys = new Set(Object.values(r.boxes).map((b) => b.y));
    expect(ys.size).toBe(1);
  });
  it('wraps when even small gaps do not fit', () => {
    const r = render(Array.from({ length: 9 }, (_, i) => `[Item number ${i}]!box`).join(' '));
    expect(new Set(Object.values(r.boxes).map((b) => b.y)).size).toBeGreaterThan(1);
  });
  it('warns when a placed shape covers the flow', () => {
    expect(render('[A]!box\n[B]!note@300,40').diagnostics.map((d) => d.code)).toContain('covers-flow');
  });
});

describe('connectors between the same pair', () => {
  it('draw side by side instead of on top of each other', () => {
    const svg = render('[A]!box [B]!box\n[A, B]!arrow "go"\n[B, A]!arrow "back"').pages[0].svg;
    const ys = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*><tspan>(go|back)</g)].map((m) => +m[1]);
    expect(ys).toHaveLength(2);
    expect(Math.abs(ys[0] - ys[1])).toBeGreaterThan(15);
  });
  it('rows make room for labels', () => {
    const r = render('[A]!box [B]!box\n[A, B]!arrow "a rather long label"');
    expect(r.boxes['b'].x - (r.boxes['a'].x + r.boxes['a'].w)).toBeGreaterThan(64);
  });
});

describe('embed', () => {
  it('draws one page as wide as asked and as tall as its content', () => {
    const r = render('---\npage: A4\n---\n[A]!box [B]!box\n[A, B]!arrow', { embed: { width: 500 } });
    expect(r.pages).toHaveLength(1);
    expect(r.pages[0].width).toBe(500);
    expect(r.pages[0].height).toBeLessThan(120);
    expect(r.pages[0].svg).toContain('width="500"');
  });
  it('grows to fit placed shapes', () => {
    const r = render('[A]!box@10,300', { embed: { width: 400 } });
    expect(r.pages[0].height).toBeGreaterThan(340);
  });
  it('never makes overflow pages', () => {
    const long = Array.from({ length: 60 }, (_, i) => `[Item ${i}]!box`).join('\n');
    expect(render(long, { embed: { width: 400 } }).pages).toHaveLength(1);
  });
  it('takes the host page fonts, ink and background', () => {
    const svg = render('# T\n\n[A]!box', { embed: { width: 400 }, fonts: { hand: "'Patrick Hand', cursive" }, ink: 'var(--ink)', background: 'var(--paper)' }).pages[0].svg;
    expect(svg).toContain("'Patrick Hand', cursive");
    expect(svg).not.toContain('Kalam');
    expect(svg).toContain('stroke="var(--ink)"');
    expect(svg).not.toContain('#1e1e1e');
    expect(svg).toContain('fill="var(--paper)"');
  });
});

describe('transparent pages', () => {
  it('put labels beside the line, with no mask', () => {
    const svg = render('[A]!box [B]!box\n[A, B]!arrow "go"', { background: 'transparent' }).pages[0].svg;
    expect(svg).not.toMatch(/<rect [^>]*rx="4" fill="transparent"/);
    const y = +/<text x="[\d.]+" y="([\d.]+)"[^>]*><tspan>go</.exec(svg)![1];
    const r = render('[A]!box [B]!box\n[A, B]!arrow "go"', { background: 'transparent' });
    expect(y).toBeLessThan(r.boxes['a'].y + r.boxes['a'].h / 2);
  });
});

describe('dark paper', () => {
  it('darkens fills and lightens colored text', () => {
    const light = render('[A]!blue', { background: 'transparent' }).pages[0].svg;
    const dark = render('[A]!blue', { background: 'transparent', dark: true }).pages[0].svg;
    expect(light).toContain('#a5d8ff');
    expect(dark).not.toContain('#a5d8ff');
    expect(dark).not.toContain('fill="#1971c2" xml:space');
  });
});
