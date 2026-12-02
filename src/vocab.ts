// The words a modifier can be, and the palette. One place, so the parser,
// renderer, editor and docs agree.
import type { ConnectorStyle, ShapeKind, ShapeStyle } from './ast.js';

export const KINDS: Record<string, ShapeKind> = {
  box: 'box',
  rect: 'box',
  rectangle: 'box',
  round: 'round',
  circle: 'circle',
  ellipse: 'circle',
  oval: 'circle',
  diamond: 'diamond',
  note: 'note',
  sticky: 'note',
  text: 'text',
  frame: 'frame',
  db: 'db',
  cylinder: 'db',
  database: 'db',
  book: 'book',
};

export const SHAPE_STYLES: ShapeStyle[] = ['dashed', 'dotted', 'thick', 'fill', 'big', 'small'];
export const CONNECTOR_STYLES: ConnectorStyle[] = ['dashed', 'dotted', 'thick', 'both', 'elbow'];
export const CONNECTOR_KINDS = ['arrow', 'line'] as const;

/** Stroke and light fill for each named color (Open Color, as Excalidraw uses). */
export const PALETTE: Record<string, { stroke: string; fill: string }> = {
  black: { stroke: '#1e1e1e', fill: '#f1f3f5' },
  gray: { stroke: '#868e96', fill: '#e9ecef' },
  red: { stroke: '#e03131', fill: '#ffc9c9' },
  pink: { stroke: '#c2255c', fill: '#fcc2d7' },
  purple: { stroke: '#6741d9', fill: '#d0bfff' },
  blue: { stroke: '#1971c2', fill: '#a5d8ff' },
  teal: { stroke: '#0c8599', fill: '#96f2d7' },
  green: { stroke: '#2f9e44', fill: '#b2f2bb' },
  yellow: { stroke: '#f08c00', fill: '#ffec99' },
  orange: { stroke: '#e8590c', fill: '#ffd8a8' },
};

export const COLOR_NAMES = Object.keys(PALETTE);

export const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isKnownWord(w: string): boolean {
  return (
    w in KINDS ||
    w in PALETTE ||
    (SHAPE_STYLES as string[]).includes(w) ||
    (CONNECTOR_STYLES as string[]).includes(w) ||
    (CONNECTOR_KINDS as readonly string[]).includes(w)
  );
}

/** Stroke and fill for a color modifier (name or hex), or the defaults. */
export function colorPair(color: string | undefined): { stroke: string; fill: string } {
  if (!color) return { stroke: '#1e1e1e', fill: 'none' };
  const named = PALETTE[color];
  if (named) return named;
  if (HEX.test(color)) return { stroke: color, fill: tint(color, 0.75) };
  return { stroke: '#1e1e1e', fill: 'none' };
}

/** Mix a #hex color with white. */
export function tint(hex: string, amount: number): string {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255),
    g = mix((n >> 8) & 255),
    b = mix(n & 255);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

/** Mix a #hex color with black (for fills on dark paper). */
export function shade(hex: string, amount: number): string {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  const mix = (c: number) => Math.round(c * (1 - amount));
  return '#' + ((1 << 24) | (mix((n >> 16) & 255) << 16) | (mix((n >> 8) & 255) << 8) | mix(n & 255)).toString(16).slice(1);
}

export function resolveColor(c: string): string {
  return PALETTE[c]?.stroke ?? (HEX.test(c) ? c : c === 'white' ? '#ffffff' : c);
}

export const PAGE_SIZES: Record<string, [number, number]> = {
  a4: [794, 1123],
  a5: [559, 794],
  a3: [1123, 1587],
  letter: [816, 1056],
  slide: [1280, 720],
  square: [800, 800],
};
