import type { Diagnostic, Shape, Span } from './ast.js';
import type { Family, Measure } from './text.js';

export interface BookInfo {
  /** Cover image URL. */
  cover?: string;
  /** Where clicking the book goes. */
  href?: string;
}

export interface RenderOptions {
  /** Text measurer. Default: estimate() (Node); the editor passes canvasMeasure(). */
  measure?: Measure;
  /** Natural size of an image, if known (the editor preloads images). */
  imageSize?: (src: string) => { w: number; h: number } | undefined;
  /** Turn an image src into the URL to draw (e.g. relative to the file). */
  resolveSrc?: (src: string) => string;
  /** Override how a !book finds its cover and link (e.g. Textophy's own API). */
  resolveBook?: (shape: Shape) => BookInfo | undefined;
  /** Editor marks: overflow badges and ghosts for broken refs. Off for export. */
  annotate?: boolean;
  /**
   * Draw inside another page (a note, a blog post): one page of this width,
   * as tall as its content, with a small margin. Frontmatter page size is ignored.
   */
  embed?: { width: number; margin?: number };
  /** CSS font-family for each family, to match the host page's fonts. */
  fonts?: Partial<Record<'hand' | 'sans' | 'mono', string>>;
  /** The ink color (any CSS color, a var() too) in place of #1e1e1e. */
  ink?: string;
  /** Page and label background (any CSS color), in place of the frontmatter's. */
  background?: string;
  /** Dark paper: darker fills and lighter colored text, so shapes stay readable. */
  dark?: boolean;
}

export interface Ctx {
  measure: Measure;
  style: 'sketch' | 'clean';
  body: Family;
  head: Family;
  ink: string;
  /** Text scale for big pages (slides): 1 on A4. */
  scale: number;
  dark: boolean;
  background: string;
  imageSize: (src: string) => { w: number; h: number } | undefined;
  resolveSrc: (src: string) => string;
  resolveBook?: (shape: Shape) => BookInfo | undefined;
  annotate: boolean;
  warn: (code: string, message: string, span: Span, severity?: Diagnostic['severity']) => void;
}
