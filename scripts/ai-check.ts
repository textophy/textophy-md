// Checks diagrams for layout problems a writer (person or AI) wouldn't see in
// the text: diagnostics, overlapping shapes, shapes off the page, overflow,
// and arrows that pass through other shapes.
// Usage: npm run ai-check -- [files...]   (default: test/ai/*.md)
import { readFileSync, readdirSync } from 'node:fs';
import { render, connectorsOf, type ShapeBox } from '../src/index.js';

type B = { x: number; y: number; w: number; h: number };
const overlap = (a: B, b: B, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const contains = (o: B, i: B) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h;

function segHitsBox(p: { x: number; y: number }, q: { x: number; y: number }, b: B): boolean {
  // Liang–Barsky clip of the segment against the box, shrunk a little.
  const s = 4;
  const x0 = b.x + s, x1 = b.x + b.w - s, y0 = b.y + s, y1 = b.y + b.h - s;
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (const [pp, qq] of [[-dx, p.x - x0], [dx, x1 - p.x], [-dy, p.y - y0], [dy, y1 - p.y]] as const) {
    if (pp === 0) {
      if (qq < 0) return false;
    } else {
      const r = qq / pp;
      if (pp < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

const files = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync('test/ai').filter((f) => f.endsWith('.md')).map((f) => `test/ai/${f}`);
let problems = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const r = render(src);
  const out: string[] = [];
  for (const d of r.diagnostics) out.push(`${d.severity} ${d.code} (line ${d.line}): ${d.message}`);
  const boxes = Object.values(r.boxes);
  const visible = (b: ShapeBox) => b.shape.kind !== 'frame' && !(b.shape.kind === 'text' && !b.shape.plain);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.page !== b.page || !visible(a) || !visible(b)) continue;
      if (contains(a, b) || contains(b, a)) continue; // a label inside a shape is on purpose
      if (!a.flow && !b.flow) continue; // two placed shapes overlap only because someone put them there
      if (overlap(a, b, -2)) out.push(`overlap: "${a.shape.plain || a.id}" and "${b.shape.plain || b.id}"`);
    }
  for (const p of r.doc.pages)
    for (const c of connectorsOf(p))
      for (let k = 0; k + 1 < c.targets.length; k++) {
        const A = c.targets[k] ? r.boxes[c.targets[k]!] : null;
        const B = c.targets[k + 1] ? r.boxes[c.targets[k + 1]!] : null;
        if (!A || !B || c.styles.includes('elbow')) continue;
        const ca = { x: A.x + A.w / 2, y: A.y + A.h / 2 }, cb = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
        for (const o of boxes)
          if (o.page === A.page && o !== A && o !== B && visible(o) && !contains(o, A) && !contains(o, B) && segHitsBox(ca, cb, o))
            out.push(`arrow ${c.refs[k]} → ${c.refs[k + 1]} crosses "${o.shape.plain || o.id}"`);
      }
  const status = out.length ? 'FIX' : 'ok ';
  console.log(`${status} ${f}  (${r.pages.length} page${r.pages.length > 1 ? 's' : ''}, ${boxes.length} shapes)`);
  for (const o of out) console.log('     ' + o);
  problems += out.length;
}
console.log(problems ? `\n${problems} problem(s)` : '\nall clean');
process.exitCode = problems ? 1 : 0;
