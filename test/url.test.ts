import { describe, expect, it } from 'vitest';
import { render } from '../src/index.js';
import { safeHref, safeSrc } from '../src/url.js';

const bad = ['javascript:alert(1)', 'JavaScript:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', 'java\nscript:x', 'vbscript:x', 'data:text/html,<script>x</script>', 'file:///etc/passwd'];

describe('links and sources from the text', () => {
  it.each(bad)('drops %j as a link', (u) => expect(safeHref(u)).toBeUndefined());
  it.each(['https://textophy.me', 'http://x.y/a?b', 'mailto:a@b.c', '#page-2', 'notes.md', '/posts/3', '../a/b.md'])('keeps %j', (u) => expect(safeHref(u)).toBe(u));
  it('keeps only image sources that load as images', () => {
    expect(safeSrc('javascript:x')).toBeUndefined();
    expect(safeSrc('data:image/svg+xml,<svg onload=x>')).toBeUndefined();
    expect(safeSrc('data:image/png;base64,AAAA')).toBeDefined();
    expect(safeSrc('https://covers.openlibrary.org/b/isbn/1-M.jpg')).toBeDefined();
    expect(safeSrc('shot.png')).toBe('shot.png');
  });
  it('never draws a javascript: link, in a shape, Markdown text, an image or a book', () => {
    const src = [
      '[Click](javascript:alert(1))!box',
      '[Also](java\tscript:alert(1))!book',
      '[Cover](cover:javascript:alert(1))!book',
      '![x](javascript:alert(1))@10,10',
      '',
      '[text link](javascript:alert(1)) and ![img](javascript:alert(2))',
    ].join('\n');
    for (const p of render(src).pages) expect(p.svg.toLowerCase()).not.toMatch(/href="[^"]*script/);
  });
  it('still draws good links', () => {
    const svg = render('[Docs](https://x.y)!box\n\n[t](https://a.b)').pages[0].svg;
    expect(svg).toContain('href="https://x.y"');
    expect(svg).toContain('href="https://a.b"');
  });
});
