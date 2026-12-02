import { describe, expect, it } from 'vitest';
import { parse, type Connector, type Row, type Shape } from '../src/index.js';

const rows = (src: string) => parse(src).pages.flatMap((p) => p.blocks.filter((b): b is Row => b.type === 'row'));
const items = (src: string) => rows(src).flatMap((r) => r.items);
const shape = (src: string) => items(src)[0] as Shape;
const codes = (src: string) => parse(src).diagnostics.map((d) => d.code);

describe('shapes', () => {
  it('reads the bracket defaults', () => {
    expect(items('[A]!red (B)!red <C>!red').map((s) => (s as Shape).kind)).toEqual(['box', 'circle', 'diamond']);
  });
  it('lets a modifier override the bracket', () => {
    expect(shape('(Text)!diamond').kind).toBe('diamond');
    expect(shape('[x]!ellipse').kind).toBe('circle');
    expect(shape('[x]!cylinder').kind).toBe('db');
  });
  it('reads colors, styles, id, place and size', () => {
    const s = shape('[Hello]!box!#FF8800!dashed!big^hi@10,20~120,60');
    expect(s).toMatchObject({ kind: 'box', color: '#ff8800', styles: ['dashed', 'big'], id: 'hi', explicitId: true, at: { x: 10, y: 20 }, size: { w: 120, h: 60 } });
  });
  it('keeps the source span of every part', () => {
    const src = 'x\n\n[Hi]!red@1,2~3,4';
    const s = shape(src);
    expect(src.slice(s.parts.text.start, s.parts.text.end)).toBe('Hi');
    expect(src.slice(s.parts.at!.start, s.parts.at!.end)).toBe('@1,2');
    expect(src.slice(s.parts.size!.start, s.parts.size!.end)).toBe('~3,4');
    expect(src.slice(s.parts.color!.start, s.parts.color!.end)).toBe('!red');
    expect(src.slice(s.span.start, s.span.end)).toBe('[Hi]!red@1,2~3,4');
  });
  it('reads width-only size', () => {
    expect(shape('![a](b.png)~200').size).toEqual({ w: 200 });
  });
  it('unescapes text and keeps inline markdown', () => {
    const s = shape('[a \\] b\\ncd **e**]!box');
    expect(s.text).toBe('a ] b\ncd **e**');
    expect(s.plain).toBe('a ] b cd e');
  });
  it('reads links, books and images', () => {
    expect(shape('[Docs](https://x.y)!blue')).toMatchObject({ href: 'https://x.y', kind: 'box' });
    expect(shape('[Dune by F](isbn:9780441013593)!book')).toMatchObject({ kind: 'book', href: 'isbn:9780441013593' });
    expect(shape('![Logo](logo.png)@1,2')).toMatchObject({ kind: 'image', src: 'logo.png', text: 'Logo' });
  });
  it('gives auto ids from the text, unique', () => {
    expect(items('[Sign in?]!box [Sign in?]!box').map((s) => (s as Shape).id)).toEqual(['sign-in', 'sign-in-2']);
  });
  it('allows up to 3 leading spaces', () => {
    expect(items('   [A]!box')).toHaveLength(1);
    expect(items('    [A]!box')).toHaveLength(0);
  });
});

describe('collisions with markdown', () => {
  it.each([
    'I said (wow)!great',
    '[1] [2]',
    '- [ ] task',
    '- [A]!box',
    '> [A]!box',
    '| [A]!box |',
    '`[A]!box`',
    '[[wiki]]!box',
    '\\[A]!box',
    '[link](https://x.y)',
    '![img](a.png)',
    '[A]![b](c.png)',
    '<div>',
    '[ref]: https://x.y',
    '(see above)',
  ])('%s stays text', (line) => {
    expect(items(line)).toHaveLength(0);
  });
  it('ignores fenced code', () => {
    expect(items('```\n[A]!box\n---\n```')).toHaveLength(0);
    expect(parse('```\n\n---\n```').pages).toHaveLength(1);
  });
  it('warns about a near miss', () => {
    expect(codes('[A]!box [B]')).toContain('not-an-element');
    expect(codes('[Hello]!wow')).toContain('not-an-element');
    expect(codes('[A]!box!sparkly')).toContain('unknown-modifier');
  });
  it('does not warn about ordinary prose', () => {
    expect(parse('(see above) we went\n\n[1] [2]').diagnostics).toEqual([]);
  });
});

describe('connectors', () => {
  it('resolves refs by text, case-insensitively, and by id', () => {
    const c = items('[Start]!box [End]!box^e\n[start, ^e]!arrow')[2] as Connector;
    expect(c.targets).toEqual(['start', 'e']);
    const d = items('[Start]!box [End]!box^e\n[Start, e]!line')[2] as Connector;
    expect(d.targets).toEqual(['start', 'e']);
  });
  it('reads chains, labels and styles', () => {
    const c = items('[A]!box [B]!box [C]!box\n[A, B, C]!arrow!dashed!red "one" "two"')[3] as Connector;
    expect(c).toMatchObject({ kind: 'arrow', refs: ['A', 'B', 'C'], labels: ['one', 'two'], color: 'red', styles: ['dashed'] });
  });
  it('escapes commas in refs', () => {
    const c = items('[A, B]!box\n[A\\, B, A\\, B]!line')[1] as Connector;
    expect(c.refs).toEqual(['A, B', 'A, B']);
    expect(c.targets[0]).toBe('a-b');
  });
  it('reports unknown and ambiguous refs', () => {
    expect(codes('[A]!box\n[A, Z]!arrow')).toContain('unknown-ref');
    expect(codes('[A]!box [A]!box [B]!box\n[A, B]!arrow')).toContain('ambiguous-ref');
    expect(codes('[A]!box\n\n---\n\n[B]!box\n[A, B]!arrow')).toContain('unknown-ref');
    expect(codes('[A]!arrow')).toContain('connector-refs');
  });
});

describe('pages and frontmatter', () => {
  it('reads frontmatter', () => {
    const d = parse('---\npage: A4 landscape\nmargin: 32\nstyle: clean\ntitle: "Hi"\n---\n# x');
    expect(d.settings).toMatchObject({ page: { name: 'A4', width: 1123, height: 794, landscape: true }, margin: 32, style: 'clean', title: 'Hi' });
  });
  it('reads WxH and named sizes', () => {
    expect(parse('---\npage: 800x600\n---\n').settings.page).toMatchObject({ width: 800, height: 600 });
    expect(parse('---\npage: slide\n---\n').settings.page).toMatchObject({ width: 1280, height: 720 });
    expect(codes('---\npage: huge\n---\n')).toContain('page-size');
  });
  it('splits pages on --- after a blank line only', () => {
    expect(parse('a\n\n---\n\nb').pages).toHaveLength(2);
    expect(parse('Title\n---\nb').pages).toHaveLength(1);
    expect(parse('---\npage: A5\n---\n\n# one\n\n---\n\n# two\n\n---\n\n# three').pages).toHaveLength(3);
  });
  it('does not leave an empty first page for a leading break', () => {
    expect(parse('---\npage: A5\n---\n---\n\n# one').pages).toHaveLength(1);
  });
  it('treats a non-key file start as markdown', () => {
    const d = parse('---\n\nhello\n\n---\n\nworld');
    expect(d.frontmatter).toBeNull();
    expect(d.pages).toHaveLength(2);
  });
  it('never throws on odd input', () => {
    for (const s of ['', '\n', '[', '[]!', '[A]!box!', '(((', '<<<>>>!red', '---', '---\n---', '![', '[a](', '\r\n[A]!box\r\n'])
      expect(() => parse(s)).not.toThrow();
  });
  it('handles CRLF', () => {
    expect(items('[A]!box\r\n[B]!box\r\n[A, B]!arrow')).toHaveLength(3);
  });
});

describe('frontmatter position', () => {
  it('reads frontmatter after blank lines and HTML comments', () => {
    expect(parse('<!-- a note -->\n\n---\npage: slide\n---\n# x').settings.page.name).toBe('slide');
    expect(parse('<!--\nmulti\nline\n-->\n---\npage: A5\n---\n').settings.page.name).toBe('A5');
  });
  it('does not read frontmatter after content', () => {
    expect(parse('# Title\n\n---\npage: slide\n---\n').settings.page.name).toBe('A4');
  });
});

describe('pasted and contenteditable text', () => {
  it('treats a no-break space between items as a space', () => {
    expect(items('[A]!box\u00a0 [B]!box\n[A, B]!arrow\u00a0"go"')).toHaveLength(3);
  });
});

describe('drawings: groups of shape lines', () => {
  it('an arrow finds shapes in its own group first', () => {
    const src = '[Idea]!box [Plan]!box\n[Idea, Plan]!arrow\n\nSome words.\n\n[Idea]!box [Plan]!box\n[Idea, Plan]!arrow';
    const d = parse(src);
    expect(d.diagnostics).toEqual([]);
    const cs = d.pages[0].blocks.flatMap((b) => (b.type === 'row' ? b.items : [])).filter((i): i is Connector => i.type === 'connector');
    expect(cs[0].targets).toEqual(['idea', 'plan']);
    expect(cs[1].targets).toEqual(['idea-2', 'plan-2']);
  });
  it('still reaches shapes elsewhere on the page', () => {
    expect(parse('[A]!box\n\ntext\n\n[B]!box\n[A, B]!arrow').diagnostics).toEqual([]);
  });
});
