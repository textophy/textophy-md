// Export: SVG and PNG of one page (fonts and images embedded), and print/PDF.
import kalam400 from '@fontsource/kalam/files/kalam-latin-400-normal.woff2?url';
import kalam700 from '@fontsource/kalam/files/kalam-latin-700-normal.woff2?url';
import inter400 from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
import inter700 from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import { render, type RenderOptions } from '../src/index.js';

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function dataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const b = await res.blob();
    return await new Promise((ok) => {
      const r = new FileReader();
      r.onload = () => ok(r.result as string);
      r.onerror = () => ok(null);
      r.readAsDataURL(b);
    });
  } catch {
    return null;
  }
}

let fontCache: string | null = null;
async function fontCss(): Promise<string> {
  if (fontCache !== null) return fontCache;
  const faces: [string, number, string][] = [
    ['Kalam', 400, kalam400],
    ['Kalam', 700, kalam700],
    ['Inter', 400, inter400],
    ['Inter', 700, inter700],
  ];
  let css = '';
  for (const [fam, w, url] of faces) {
    const d = await dataUrl(url);
    if (d) css += `@font-face{font-family:${fam};font-weight:${w};src:url(${d}) format("woff2")}`;
  }
  return (fontCache = css);
}

/** One page as a standalone SVG: fonts embedded, images inlined when they can be fetched. */
async function standalone(text: string, page: number, opts: RenderOptions): Promise<{ svg: string; w: number; h: number } | null> {
  const r = render(text, { ...opts, annotate: false });
  const p = r.pages[Math.min(page, r.pages.length - 1)];
  if (!p) return null;
  let svg = p.svg.replace('<defs>', `<defs><style>${await fontCss()}</style>`);
  const hrefs = [...new Set([...svg.matchAll(/<image href="([^"]+)"/g)].map((m) => m[1]))];
  for (const h of hrefs) {
    if (h.startsWith('data:')) continue;
    const d = await dataUrl(h.replace(/&amp;/g, '&'));
    if (d) svg = svg.split(`<image href="${h}"`).join(`<image href="${d}"`);
  }
  return { svg, w: p.width, h: p.height };
}

export async function exportSvg(text: string, page: number, opts: RenderOptions, name: string) {
  const s = await standalone(text, page, opts);
  if (s) download(new Blob([s.svg], { type: 'image/svg+xml' }), name);
}

export async function exportPng(text: string, page: number, opts: RenderOptions, name: string, scale = 2) {
  const s = await standalone(text, page, opts);
  if (!s) return;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.svg);
  await img.decode().catch(() => undefined);
  const c = document.createElement('canvas');
  c.width = s.w * scale;
  c.height = s.h * scale;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, c.width, c.height);
  c.toBlob((b) => b && download(b, name), 'image/png');
}

/** Print every page at its real size (the browser's dialog can save a PDF). */
export async function printPages(text: string, opts: RenderOptions) {
  const r = render(text, { ...opts, annotate: false });
  const box = document.getElementById('print')!;
  const { width, height } = r.doc.settings.page;
  box.innerHTML =
    `<style>@page{size:${width}px ${height}px;margin:0}</style>` +
    r.pages.map((p) => `<div class="print-page" style="width:${width}px;height:${height}px">${p.svg}</div>`).join('');
  await document.fonts.ready;
  const imgs = [...box.querySelectorAll('image')];
  await Promise.race([new Promise((ok) => setTimeout(ok, 1500)), Promise.all(imgs.map(() => Promise.resolve()))]);
  window.print();
  setTimeout(() => (box.innerHTML = ''), 500);
}
