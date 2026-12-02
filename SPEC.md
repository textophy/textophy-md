# Textophy md: specification v1

A Textophy md file is an ordinary Markdown file. Textophy draws it as one or more
fixed-size pages. Plain Markdown flows top to bottom; lines made of
`!`-modified elements are drawn as shapes, images, books and arrows, like a
whiteboard. Every `.md` file is a valid page, and every page is plain text that
a person or an AI can read and write by hand.

Design rules the syntax follows:

1. **Meaning first, layout optional.** Write what exists and what connects.
   Positions only appear in the file when someone places a shape by hand.
2. **Prose never turns into a drawing by accident.** Shapes are only read on
   lines that contain nothing else (section 4).
3. **Small diffs.** Moving a shape changes one `@x,y` on one line. Nothing is
   hidden, generated or binary.

---

## 1. File

```
file        = [frontmatter] page *( pagebreak page )
frontmatter = "---" NL *( key ":" value NL ) "---" NL      ; see 1.1
pagebreak   = BLANKLINE "---" NL                            ; see 1.2
page        = *( markdown-block | element-line )
```

### 1.1 Frontmatter

Optional. It is read when the first line that isn't blank or an HTML comment
is `---`, followed by `key: value` lines and a closing `---`. One `key: value`
per line. Unknown keys are kept and ignored.

| Key | Values | Default |
|---|---|---|
| `page` | `A4`, `A5`, `A3`, `letter`, `slide`, `square`, or `WxH` in px (`800x600`); add `landscape` to swap sides (`A4 landscape`) | `A4` |
| `margin` | px around the content | `48` |
| `style` | `sketch` (hand-drawn) or `clean` | `sketch` |
| `background` | a color name or `#hex` | `white` |
| `title` | any text, used for the tab and for export file names | first heading |

Sizes are CSS pixels at 96 dpi: A4 794×1123, A5 559×794, A3 1123×1587,
letter 816×1056, slide 1280×720, square 800×800. Text on `slide` pages is drawn 1.4× larger.

### 1.2 Pages

A line that is exactly `---` (spaces around are allowed) starts a new page when
the line before it is blank, or when it is the first line after the
frontmatter. Without a blank line before it, CommonMark reads `---` as an
underline heading (`Title` + `---` = h2), and so does Textophy. For a
horizontal rule, write `***` or `___`. Lines inside a fenced code block never
break a page.

Pages can be linked as `#page-2` (1-based).

---

## 2. Elements

An **element line** is a line whose only content, apart from up to 3 leading
spaces and any whitespace between items, is one or more **items**. Items are
separated by whitespace. Each item is a shape, an image or a connector.

```
item       = shape | image | connector
shape      = open text close [ "(" target ")" ] mods        ; target only after [ ]
image      = "![" alt "](" src ")" mods
connector  = "[" ref *( "," ref ) "]" mods label*            ; mods include arrow or line
open/close = "[" "]"  |  "(" ")"  |  "<" ">"
mods       = mod *mod                                       ; no spaces inside an item
mod        = "!" word | "!#" hex | "@" int "," int | "~" int [ "," int ] | "^" id
label      = WS '"' text '"'
```

There are no spaces before `!`, `@`, `~` or `^`. An item ends at the first
whitespace after its modifiers.

### 2.1 Shapes

The bracket chooses the default shape. A shape modifier overrides it.

| Write | Draws |
|---|---|
| `[Text]!blue` | box (rectangle) |
| `(Text)!blue` | ellipse |
| `<Text>!blue` | diamond |
| `[Text]!round` | rounded box |
| `[Text]!circle` | ellipse (`ellipse`, `oval` also work) |
| `[Text]!diamond` | diamond |
| `[Text]!note` | sticky note, yellow unless colored |
| `[Text]!text` | text only, no border |
| `[Text]!frame` | titled container, drawn behind other shapes |
| `[Text]!db` | cylinder (`cylinder`, `database` also work) |
| `[Title by Author](isbn:…)!book` | book cover (section 2.4) |

`box` also accepts `rect` and `rectangle`; `note` also accepts `sticky`.

Shape text can use `**bold**`, `*italic*`, `` `code` `` and `~~strike~~`.
`\n` breaks a line. Escape a closing bracket as `\]`, `\)` or `\>`, and a
backslash as `\\`.

### 2.2 Modifiers

| Kind | Modifiers | Meaning |
|---|---|---|
| Color | `red` `orange` `yellow` `green` `teal` `blue` `purple` `pink` `gray` `black`, or `#rgb` / `#rrggbb` | stroke, plus a light tint as fill |
| Style | `dashed` `dotted` `thick` | stroke style |
| | `fill` | solid fill in the color, with white text |
| | `big` `small` | text size (28 / 14 instead of 18) |
| Connector | `arrow` `line` | makes the item a connector (2.5) |
| | `both` | arrowhead on both ends |
| | `elbow` | right-angled route; an arrow going back up, or back along its row, loops around the outside |
| Name | `^id` | a name for arrows to use (letters, digits, `-`, `_`) |
| Place | `@x,y` | top-left corner, in page px from the page's top-left. Takes the shape out of the flow. |
| Size | `~w,h` or `~w` | size in px. `~w` alone keeps the aspect ratio (images, books) or fits the height to the text. |

Modifiers can go in any order. The editor writes them as shape, color, style,
name, then `@`, then `~`.

### 2.3 Images

`![alt](src)` followed by at least one modifier is an image element:
`![Logo](logo.png)@40,40~120`. A Markdown image with no modifier is a normal
Markdown image in the flow. `src` is a URL or a path relative to the file.

### 2.4 Links and books

Any `[ ]` shape can link: `[Docs](https://example.com)!blue` opens the page,
`[Next](#page-2)!round` jumps to page 2, `[Chapter 2](chapter-2.md)!box` opens
another file. In the editor, Ctrl/⌘-click follows the link and a plain click
selects.

`!book` draws a book cover. The link target says which book:

| Target | Cover |
|---|---|
| `isbn:9780441013593` | Open Library cover for that ISBN |
| `olid:OL7353617M` | Open Library cover for that edition |
| `cover:https://…/cover.jpg` | that image |
| `https://textophy.me/books/42` (any URL) | the link only; cover drawn from the title |
| none | drawn from the title |

A drawn cover shows the title on a colored jacket (the color modifier picks it),
so `!book` always renders, offline too. The text is the caption under the
cover: `[Dune by Frank Herbert](isbn:9780441013593)!book`.

### 2.5 Connectors

```
[Start, Valid?]!arrow
[Valid?, Save, Done]!arrow "yes" "saved"
[^api, ^db]!line!dashed "reads"
```

- Each ref is a shape's `^id`, or its text (Markdown removed, line breaks as
  spaces). An id wins over text. Text matching is exact first, then ignores
  case.
- A ref looks first among the shapes of its own **drawing** (the group of
  consecutive element lines it sits in), then in the rest of the page. Two
  drawings on one page can each have an `[Idea]` without clashing.
- A chain of 3 or more refs draws a segment between each pair. Labels map to
  segments in order; a missing label leaves that segment unlabeled.
- Escape a comma inside a ref as `\,`.
- A ref that matches no shape on the same page is an error. The editor shows it
  as a red ghost with a "create shape" fix. A ref that matches several shapes is
  a warning, and the first one is used; give one a `^id`.
- Connectors are routed between shape edges and never take space in the flow.

### 2.6 Ids

A shape's id is its `^id`, or else a slug of its text (`Signed in?` →
`signed-in`, a repeat → `signed-in-2`). Auto ids are never written to the file.

---

## 3. Layout

1. The page's content box is the page minus `margin` on every side.
2. Markdown blocks and element lines stack top to bottom in source order.
3. **Each element line is one row**, centered horizontally, with 64 px between
   items. A row that is too wide first closes the gaps (down to 24 px) to stay
   on one line, and only then wraps onto further rows.
4. Shapes size to their text: wrapped at 220 px (150 in a diamond, 170 in an
   ellipse; wider with `big`), with
   padding, and never smaller than the shape's minimum (box 100×48, ellipse
   80×80, diamond 120×80, note 150×100, db 100×80, book 100×150 cover,
   image 200×150 when its size is unknown).
5. Gaps: 56 px between two element rows (room for arrows and labels), 28 px
   between a row and Markdown, 14 px between Markdown blocks (26 px before a
   heading).
   A labeled arrow between neighbours in a row widens their gap to fit the
   label, and a row with an `!elbow` arrow going back along it keeps 44 px
   below it for the loop.
6. A shape with `@x,y` leaves the flow. It is drawn at that position on its page,
   above the flow. An element line whose items are all placed takes no space.
7. Draw order: frames, then the flow (Markdown and row shapes), then placed
   shapes in source order, then connectors and their labels.

### 3.1 Overflow

- **Flow taller than the page:** the blocks that don't fit move to a
  continuation page of the same size, marked *overflow* in the editor. The
  file is not changed. Export includes continuation pages and reports a
  warning.
- **A single block taller than a whole page:** it goes on its own page, is
  clipped at the bottom margin, and is reported as a warning.
- **A placed shape outside the page:** it is clipped at the page edge, with a
  warning.
- **A placed shape on top of a flow shape:** both are drawn, with a warning
  (frames are meant to sit behind things and never warn).
- **Text longer than a fixed `~w,h` shape:** the text wraps; if it still
  doesn't fit, it shrinks down to 12 px, then is cut with "…", with a
  warning.

---

## 4. Markdown collision rules

1. Elements are only read on element lines (section 2). In
   `I said (wow)!great`, nothing is a shape.
2. Every item on the line must have a valid first modifier: a known word, a
   hex color, `@`, `~` or `^`. `[1] [2]` stays text. If a line mixes valid
   items with something else, it stays text and gets a warning naming the
   item that doesn't parse.
3. An unknown modifier after a valid first one is ignored, with a warning.
4. `]![` starts an image, not a modifier. `[[wiki]]`, task items
   (`- [ ] todo`), list items, block quotes, table rows, code spans, fenced
   code and indented code (4+ spaces) are never element lines.
5. `\!`, `\[`, `\(` and `\<` at the start of an item make the line text.
6. Frontmatter is only read at the top (after blank lines and HTML comments
   at most), and `---` follows rule 1.2.
7. HTML comments (`<!-- -->`) are ignored, as in Markdown.

---

## 5. AST

`parse(text)` returns the JSON described by
[`schema/ast.schema.json`](schema/ast.schema.json). Every element keeps the source
range of each of its parts (text, each modifier, `@`, `~`), so the editor can
rewrite one part without touching anything else.

---

## 6. Examples

**1. A first page**

```markdown
# Hello

This is plain Markdown.

[Idea]!yellow  [Plan]!blue  [Ship]!green
[Idea, Plan, Ship]!arrow
```

**2. Flowchart with a decision**

```markdown
(Start)!green
[Enter password]!box
<Correct?>!orange
[Home]!blue  [Try again]!red
[Start, Enter password, Correct?]!arrow
[Correct?, Home]!arrow "yes"
[Correct?, Try again]!arrow!dashed "no"
[Try again, Enter password]!arrow!elbow
```

A bare `[Enter password]` with no modifier would stay text (rule 4.2), so a
plain box is written `!box`.

**3. Architecture**

```markdown
---
page: slide
---

# How a request travels

[Browser]!round^web  [CDN]!gray
[API server]!blue^api
[Postgres]!db!purple^db  [Object store]!db^files
[^web, CDN, ^api]!arrow "HTTPS" "proxy"
[^api, ^db]!arrow!both "SQL"
[^api, ^files]!arrow!dashed "covers"
```

**4. Mind map with placed shapes**

```markdown
---
page: 800x600
---

(Reading)!fill!blue@330,260~140,80
[Books]!note@80,80
[Articles]!note!green@560,80
[Clubs]!note!pink@80,420
[Notes]!note!purple@560,420
[Reading, Books]!line
[Reading, Articles]!line
[Reading, Clubs]!line
[Reading, Notes]!line
```

**5. Reading list with covers**

```markdown
# Winter shelf

[Dune by Frank Herbert](isbn:9780441013593)!book  [The Hobbit by J.R.R. Tolkien](isbn:9780547928227)!book  [My own book]!book!teal

| Book | Status |
|---|---|
| Dune | reading |
| The Hobbit | next |
```

**6. Slides**

```markdown
---
page: slide
---

# Textophy md

Text that draws itself.

---

# Why

- Plain text you can diff
- Pages, not an endless canvas

[Write]!blue  [See]!green
[Write, See]!arrow!both
```

**7. Links between pages and files**

```markdown
# Contents

[Overview](#page-2)!round  [Glossary](glossary.md)!round  [Website](https://textophy.me)!blue
```

**8. Image annotated**

```markdown
![Screenshot](shot.svg)@48,120~440
[This button is hidden on mobile]!note!red@540,200~200
[This button is hidden on mobile, Screenshot]!arrow!red
```

**9. Kanban**

```markdown
---
page: A4 landscape
---

[To do]!frame@48,48~320,600
[Doing]!frame@400,48~320,600
[Done]!frame@752,48~320,600
[Sketch the cover]!note@78,100
[Write chapter 2]!note!blue@430,100
[Pick a title]!note!green@782,100
```

**10. Sequence of steps with labels on a chain**

```markdown
[Reader]!round  [App]!blue  [Server]!purple  [Library]!db
[Reader, App, Server, Library]!arrow "tap" "GET /books" "query"
```
