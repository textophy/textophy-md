// The AST that parse() returns. schema/ast.schema.json describes the same
// shape as JSON Schema; test/schema.test.ts keeps the two in step.

/** Offsets into the source text, [start, end), in UTF-16 code units. */
export interface Span {
  start: number;
  end: number;
}

export type ShapeKind =
  | 'box'
  | 'round'
  | 'circle'
  | 'diamond'
  | 'note'
  | 'text'
  | 'frame'
  | 'db'
  | 'book'
  | 'image';

export type ShapeStyle = 'dashed' | 'dotted' | 'thick' | 'fill' | 'big' | 'small';
export type ConnectorStyle = 'dashed' | 'dotted' | 'thick' | 'both' | 'elbow';

export interface Shape {
  type: 'shape';
  /** The ^id, or a slug of the text. Unique in the document. */
  id: string;
  explicitId: boolean;
  kind: ShapeKind;
  /** Text as written, unescaped, inline Markdown kept. "\n" is a line break. */
  text: string;
  /** Text without Markdown and line breaks; what connector refs match. */
  plain: string;
  /** Link target of [text](target), for shapes and books. */
  href?: string;
  /** Image source, for kind "image". */
  src?: string;
  /** Color name or #hex. */
  color?: string;
  styles: ShapeStyle[];
  at?: { x: number; y: number };
  size?: { w: number; h?: number };
  span: Span;
  line: number;
  col: number;
  parts: {
    text: Span;
    target?: Span;
    /** All modifiers, from the first ! @ ~ ^ to the end of the item. */
    mods: Span;
    at?: Span;
    size?: Span;
    color?: Span;
    kind?: Span;
    id?: Span;
    styles: Partial<Record<ShapeStyle, Span>>;
  };
}

export interface Connector {
  type: 'connector';
  kind: 'arrow' | 'line';
  /** Refs as written (unescaped, trimmed). */
  refs: string[];
  /** Shape id each ref resolved to, or null when nothing matched. */
  targets: (string | null)[];
  /** One label per segment, in order; may be shorter than the segments. */
  labels: string[];
  color?: string;
  styles: ConnectorStyle[];
  span: Span;
  line: number;
  col: number;
  parts: { refs: Span[]; mods: Span; labels: Span[]; color?: Span };
}

export interface Row {
  type: 'row';
  items: (Shape | Connector)[];
  span: Span;
  line: number;
}

export interface MarkdownBlock {
  type: 'markdown';
  source: string;
  span: Span;
  line: number;
  endLine: number;
}

export interface Page {
  type: 'page';
  /** 0-based. */
  index: number;
  blocks: (MarkdownBlock | Row)[];
  span: Span;
  line: number;
}

export interface PageSize {
  name: string;
  width: number;
  height: number;
  landscape: boolean;
}

export interface Settings {
  page: PageSize;
  margin: number;
  style: 'sketch' | 'clean';
  background: string;
  title?: string;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  line: number;
  col: number;
  span: Span;
}

export interface Frontmatter {
  raw: string;
  data: Record<string, string>;
  span: Span;
}

export interface Document {
  type: 'document';
  version: 1;
  frontmatter: Frontmatter | null;
  settings: Settings;
  pages: Page[];
  diagnostics: Diagnostic[];
}
