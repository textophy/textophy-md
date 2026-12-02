// Render .md files to SVG (one file per page) or to an HTML preview.
// Usage: npm run render -- file.md [more.md] [--out dir] [--html]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { render } from '../src/index.js';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : 'out';
const html = args.includes('--html');
const files = args.filter((a) => !a.startsWith('--'));
mkdirSync(out, { recursive: true });
let page = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="../node_modules/@fontsource/kalam/400.css"><link rel="stylesheet" href="../node_modules/@fontsource/kalam/700.css"><link rel="stylesheet" href="../node_modules/@fontsource/inter/400.css"><link rel="stylesheet" href="../node_modules/@fontsource/inter/700.css"><style>body{background:#e9ecef;font:14px system-ui;margin:24px}svg{display:block;margin:12px 0;box-shadow:0 1px 4px #0002;background:#fff}</style>';
for (const f of files) {
  const r = render(readFileSync(f, 'utf8'), { annotate: html });
  const name = basename(f, '.md');
  for (const d of r.diagnostics) console.log(`${f}:${d.line}:${d.col} ${d.severity} ${d.code}: ${d.message}`);
  if (html) page += `<h2>${name}</h2>` + r.pages.map((p) => p.svg.replace(/href="(?!https?:|#|data:)([^"]+\.(?:svg|png|jpe?g|gif|webp))"/g, (_m, s) => `href="../${f.replace(/[^/]+$/, '')}${s}"`)).join('');
  else r.pages.forEach((p, i) => writeFileSync(join(out, `${name}${r.pages.length > 1 ? '-' + (i + 1) : ''}.svg`), p.svg));
}
if (html) writeFileSync(join(out, 'index.html'), page);
