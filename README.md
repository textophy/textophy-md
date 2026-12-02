# Textophy md

**Markdown files that draw themselves.** A Textophy md file is an ordinary `.md`
file, and Textophy draws it as a fixed-size page you can sketch on, like a
whiteboard. Plain Markdown flows down the page. Any line made only of
`!`-modified elements becomes shapes, arrows, images or book covers. No fenced
blocks, no special mode, nothing hidden in the file.

```markdown
---
page: A4
---

# Sign-up

(Open app)!green
[Enter email]!box
<Code correct?>!orange
[Choose genres]!blue  [Show error]!red
[Open app, Enter email, Code correct?]!arrow
[Code correct?, Choose genres]!arrow "yes"
[Code correct?, Show error]!arrow!dashed "no"
```

![The editor: text on the left, the page on the right](docs/editor.png)

- **Tiny syntax.** `[Text]!red` is a red box, `(Text)` an ellipse, `<Text>` a
  diamond. `[A, B]!arrow "label"` joins two shapes. That's most of it.
- **Meaning first, layout optional.** Each line of shapes is a centered row.
  Add `@x,y` only when you want to place something by hand, and `~w,h` to size it.
- **Made for diffs.** Dragging a shape in the editor changes one `@x,y` on one
  line. Nothing else in the file moves.
- **Easy for AI.** A model reads the file as text and writes it as text. There
  are no ids or coordinates it has to invent (see [Writing with an AI](#writing-with-an-ai)).
- **Pages, not an endless canvas.** A4, A5, letter, slides or any `WxH`. A blank
  line and then `---` starts the next page.

The full grammar, overflow rules, Markdown collision rules and ten examples are
in [SPEC.md](SPEC.md).

## Cheat sheet

| Write | Get |
|---|---|
| `[Text]!blue` · `(Text)!blue` · `<Text>!blue` | box · ellipse · diamond |
| `!box !round !circle !diamond !note !text !frame !db !book` | shape kinds |
| `!red !orange !yellow !green !teal !blue !purple !pink !gray !black !#ff8800` | colors |
| `!dashed !dotted !thick !fill !big !small` | styles |
| `[A, B]!arrow "label"` · `[A, B, C]!arrow` · `!line !both !elbow` | arrows and lines |
| `[Login]!box^login` then `[^login, Home]!arrow` | names, for when two shapes share a text |
| `@x,y` · `~w,h` · `~w` | place · size |
| `[Docs](https://…)!blue` · `[Next](#page-2)!round` · `[Notes](notes.md)!box` | links |
| `![Logo](logo.png)@40,40~120` | images |
| `[Dune by Frank Herbert](isbn:9780441013593)!book` | book covers (Open Library) |

Tables, lists, task lists, quotes, code and images are plain Markdown and are
drawn in the flow.

## Use it

```bash
npm install
npm run dev          # the editor at http://localhost:5173
npm test             # parser, renderer and edit tests
npm run render -- examples/02-flowchart.md --out out   # one SVG per page
npm run ai-check     # layout checks on test/ai/*.md
npm run e2e          # drives the editor in Chromium (needs npm run dev on :5188)
```

The editor is a static site (`npm run build` writes `editor-dist/`). It has:

- Text and page side by side. Click a shape to jump to its line, or move the
  cursor onto a line to select its shape.
- Tools like Excalidraw's (V R U O D N C F T A L I B): draw shapes, drag between
  shapes to connect them, double-click to edit text, drag corners to resize.
  Every edit is a minimal text change, and Ctrl+Z works everywhere.
- A properties panel (color, kind, style, link, back to flow), a book search
  backed by Open Library, and problems listed with "create it" fixes.
- Open and save files, or open a folder so its images and linked `.md` files
  work. Export one page as SVG or PNG (fonts embedded), or every page as PDF
  through print.

### As a library

```ts
import { parse, render, edit } from 'textophy-md';

const doc = parse(text);              // AST; schema/ast.schema.json describes it
const { pages, boxes, diagnostics } = render(text);   // one SVG string per page
const s = doc.pages[0].blocks.find((b) => b.type === 'row')!.items[0];
edit.applyChanges(text, [edit.moveShape(s, 100, 200)]); // "[A]!box" -> "[A]!box@100,200"
```

`render` takes `measure` (text widths; the browser passes `canvasMeasure()`),
`imageSize`, `resolveSrc` and `resolveBook`. `resolveBook` lets an app such as
Textophy fill in covers and links from its own catalogue.

### Inside another page

`npm run build:lib` writes `dist/textophy-md.js`, one ES module with its
dependencies, for pages without a bundler. To draw a few lines inside a note
or a post, ask for an embedded page:

```js
import { render, canvasMeasure } from './textophy-md.js';

const fonts = { hand: "'Patrick Hand', cursive" };
const { pages } = render(lines, {
  embed: { width: el.clientWidth },  // as wide as the column, as tall as the drawing
  measure: canvasMeasure(fonts),
  fonts,
  ink: 'var(--ink)',                  // any CSS color
  background: 'transparent',          // labels then sit beside their arrows
  dark: matchMedia('(prefers-color-scheme: dark)').matches,
});
el.attachShadow({ mode: 'open' }).innerHTML = pages[0].svg;
```

Textophy stores each drawing in a note as `<div class="tmd">` with the lines
as its text, and draws it this way: a shadow root isn't part of `innerHTML`, so
the stored note stays plain text.

## Writing with an AI

Paste this into the model's instructions:

> Write Textophy md: ordinary Markdown, plus lines made only of shapes.
> Shapes: `[Text]!box`, `(Text)!circle`, `<Text>!diamond`, `[Text]!note`,
> `[Text]!db`, `[Text]!round`, `[Text]!text`. Every shape needs at least one
> `!modifier`, with no spaces inside an item. Colors: `!red !orange !yellow
> !green !teal !blue !purple !pink !gray !black`. Each line of shapes is one
> centered row, so put shapes that belong side by side on the same line.
> Connect with `[A, B]!arrow "label"` on its own line, naming shapes by their
> text. Use `!dashed`, `!both`, `!elbow` for back-edges. Give a shape `^id`
> only when two shapes share a text. Use `@x,y` (and `~w,h`) only for
> free-form layouts such as mind maps; pages are 794×1123 px (A4) unless
> frontmatter says `page: slide` (1280×720) or `page: WxH`.

`test/ai/` holds 20 diagrams written that way from plain-English prompts
(the prompt is the first line of each file). `npm run ai-check` renders them
and reports overlaps, shapes off the page, overflow and arrows that cross
other shapes. Writing them changed the format: frontmatter may now follow a
comment, rows close their gaps before wrapping, two-way arrows sit side by
side, and a placed shape covering the flow is a warning.

## Layout of this repo

```
SPEC.md                 the format
schema/ast.schema.json  JSON Schema of parse()'s output
src/                    parser, layout, SVG renderer, edits (no DOM needed)
editor/                 the web editor (Vite, CodeMirror 6, rough.js)
examples/               ten example pages
test/                   vitest suites; test/ai holds the AI-written diagrams
scripts/                render, ai-check, e2e
```

## License

MIT. Fonts: Kalam and Inter, both under the SIL Open Font License, through
Fontsource. Covers come from Open Library's cover service.
