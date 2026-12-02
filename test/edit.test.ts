import { describe, expect, it } from 'vitest';
import { edit, parse, shapesOf, type Shape } from '../src/index.js';

const { applyChanges } = edit;
const run = (src: string, f: (doc: ReturnType<typeof parse>, s: Shape) => edit.Change | edit.Change[], text: string) => {
  const doc = parse(src);
  const s = shapesOf(doc).find((x) => x.plain === text)!;
  const ch = f(doc, s);
  return applyChanges(src, Array.isArray(ch) ? ch : [ch]);
};

describe('edits are minimal', () => {
  const src = '# Title\n\n[A]!box [B]!blue\n[A, B]!arrow\n';
  it('adds @x,y to the one item moved', () => {
    expect(run(src, (_, s) => edit.moveShape(s, 100.4, 39.6), 'B')).toBe('# Title\n\n[A]!box [B]!blue@100,40\n[A, B]!arrow\n');
  });
  it('rewrites an existing @x,y in place', () => {
    expect(run('[A]!box@1,2~3,4', (_, s) => edit.moveShape(s, 5, 6), 'A')).toBe('[A]!box@5,6~3,4');
  });
  it('puts @ before ~ when adding', () => {
    expect(run('[A]!box~30,40', (_, s) => edit.moveShape(s, 5, 6), 'A')).toBe('[A]!box@5,6~30,40');
  });
  it('resizes', () => {
    expect(run('[A]!box', (_, s) => edit.resizeShape(s, 120, 60), 'A')).toBe('[A]!box~120,60');
    expect(run('[A]!box~1,2', (_, s) => edit.resizeShape(s, 120, undefined), 'A')).toBe('[A]!box~120');
  });
  it('snaps back to flow', () => {
    expect(run('[A]!box@1,2~3,4', (_, s) => edit.unplace(s), 'A')).toBe('[A]!box~3,4');
  });
  it('changes text and the refs that used it', () => {
    expect(run(src, (d, s) => edit.setText(d, src, s, 'Alpha, one'), 'A')).toBe('# Title\n\n[Alpha, one]!box [B]!blue\n[Alpha\\, one, B]!arrow\n');
    expect(run('(Hi)!red', (d, s) => edit.setText(d, '(Hi)!red', s, 'a)b'), 'Hi')).toBe('(a\\)b)!red');
  });
  it('keeps ^id refs when text changes', () => {
    const s2 = '[A]!box^a [B]!box\n[^a, B]!arrow';
    expect(run(s2, (d, s) => edit.setText(d, s2, s, 'Z'), 'A')).toBe('[Z]!box^a [B]!box\n[^a, B]!arrow');
  });
  it('sets and clears colors', () => {
    expect(run(src, (_, s) => edit.setColor(s, 'red'), 'A')).toBe('# Title\n\n[A]!box!red [B]!blue\n[A, B]!arrow\n');
    expect(run(src, (_, s) => edit.setColor(s, 'green'), 'B')).toContain('[B]!green');
  });
  it('toggles styles without leaving an item bare', () => {
    expect(run('[A]!box', (_, s) => edit.toggleStyle(s, 'dashed'), 'A')).toBe('[A]!box!dashed');
    expect(run('[A]!dashed', (_, s) => edit.toggleStyle(s, 'dashed'), 'A')).toBe('[A]!box');
    expect(run('[A]!box!dotted', (_, s) => edit.toggleStyle(s, 'dashed'), 'A')).toBe('[A]!box!dashed');
  });
  it('changes kind', () => {
    const s = '[A]!red';
    expect(run(s, (_, x) => edit.setKind(s, x, 'note'), 'A')).toBe('[A]!note!red');
    const s2 = '(A)!circle!red';
    expect(run(s2, (_, x) => edit.setKind(s2, x, 'circle'), 'A')).toBe('(A)!red');
  });
  it('deletes a shape, its line, and arrows that used it', () => {
    expect(run(src, (d, s) => edit.deleteShape(d, src, s), 'B')).toBe('# Title\n\n[A]!box\n');
    const chain = '[A]!box [B]!box [C]!box\n[A, B, C]!arrow';
    expect(run(chain, (d, s) => edit.deleteShape(d, chain, s), 'B')).toBe('[A]!box [C]!box\n[A, C]!arrow');
    const solo = 'x\n\n[A]!box\n\ny';
    expect(run(solo, (d, s) => edit.deleteShape(d, solo, s), 'A')).toBe('x\n\n\ny');
  });
  it('appends a line at the end of the right page', () => {
    const pages = '# one\n\n---\n\n# two\n';
    const d = parse(pages);
    expect(applyChanges(pages, [edit.appendLine(d, pages, 0, '[N]!box')])).toBe('# one\n[N]!box\n\n---\n\n# two\n');
    expect(applyChanges(pages, [edit.appendLine(d, pages, 1, '[N]!box')])).toBe('# one\n\n---\n\n# two\n[N]!box\n');
  });
  it('connects shapes by text, or adds ^ids when the text is ambiguous', () => {
    const s = '[A]!box [B]!box';
    const d = parse(s);
    const [a, b] = shapesOf(d);
    expect(applyChanges(s, edit.connect(d, s, a, b))).toBe('[A]!box [B]!box\n[A, B]!arrow');
    const dup = '[A]!box [A]!box';
    const dd = parse(dup);
    const [x, y] = shapesOf(dd);
    expect(applyChanges(dup, edit.connect(dd, dup, x, y))).toBe('[A]!box^a [A]!box^a-2\n[a, a-2]!arrow');
  });
  it('writes new shapes the short way', () => {
    expect(edit.shapeToken({ kind: 'circle', text: 'Hi' })).toBe('(Hi)!circle');
    expect(edit.shapeToken({ kind: 'diamond', text: 'Ok?', at: { x: 10, y: 20 } })).toBe('<Ok?>@10,20');
    expect(edit.shapeToken({ kind: 'note', text: 'a]b', color: 'pink', size: { w: 100, h: 80 } })).toBe('[a\\]b]!note!pink~100,80');
    for (const t of [edit.shapeToken({ kind: 'circle', text: 'Hi' }), edit.shapeToken({ kind: 'box', text: 'x' })])
      expect(shapesOf(parse(t))).toHaveLength(1);
  });
});

describe('links and connector styles', () => {
  it('sets, changes and clears links', () => {
    expect(run('[A]!box', (_, s) => edit.setHref('[A]!box', s, 'https://x.y'), 'A')).toBe('[A](https://x.y)!box');
    expect(run('[A](a.md)!box', (_, s) => edit.setHref('[A](a.md)!box', s, 'b.md'), 'A')).toBe('[A](b.md)!box');
    expect(run('[A](a.md)!box', (_, s) => edit.setHref('[A](a.md)!box', s, null), 'A')).toBe('[A]!box');
  });
  it('toggles connector styles', () => {
    const src = '[A]!box [B]!box\n[A, B]!arrow!dotted';
    const c = parse(src).pages[0].blocks.flatMap((b) => (b.type === 'row' ? b.items : [])).find((i) => i.type === 'connector') as import('../src/index.js').Connector;
    expect(applyChanges(src, edit.toggleConnectorStyle(c, 'dashed', src))).toBe('[A]!box [B]!box\n[A, B]!arrow!dashed');
    expect(applyChanges(src, edit.toggleConnectorStyle(c, 'dotted', src))).toBe('[A]!box [B]!box\n[A, B]!arrow');
    expect(applyChanges(src, edit.setConnectorKind(c, 'line', src))).toBe('[A]!box [B]!box\n[A, B]!line!dotted');
  });
});

describe('links on ellipses and diamonds', () => {
  it('rewrites (Text) and <Text> so they can carry a link', () => {
    expect(run('(Plan)!red@10,20', (_, s) => edit.setHref('(Plan)!red@10,20', s, 'https://x.y'), 'Plan')).toBe('[Plan](https://x.y)!circle!red@10,20');
    expect(run('<Ok?>@1,2', (_, s) => edit.setHref('<Ok?>@1,2', s, 'https://x.y'), 'Ok?')).toBe('[Ok?](https://x.y)!diamond@1,2');
    expect(run('(A]b)!circle', (_, s) => edit.setHref('(A]b)!circle', s, 'https://x.y'), 'A]b')).toBe('[A\\]b](https://x.y)!circle');
  });
});
