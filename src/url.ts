// Links and image sources come from the text, which anyone can write (and a
// drawing in a public note is seen by others). Only harmless ones reach the SVG.

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/** Browsers ignore tabs, newlines and control characters inside a scheme ("java\tscript:"). */
function squash(u: string): string {
  return u.replace(/[\u0000- \u007f]/g, '');
}

/** A link target that is safe to click: http(s), mailto, or a relative path / #anchor. */
export function safeHref(u: string | undefined): string | undefined {
  if (!u) return undefined;
  const s = squash(u);
  const m = SCHEME.exec(s);
  if (!m) return u.trim() || undefined;
  return /^(https?|mailto)$/i.test(m[1]) ? u.trim() : undefined;
}

/** An image source that is safe to load: http(s), blob, a raster data: URL, or a relative path. */
export function safeSrc(u: string | undefined): string | undefined {
  if (!u) return undefined;
  const s = squash(u);
  const m = SCHEME.exec(s);
  if (!m) return u.trim() || undefined;
  if (/^(https?|blob)$/i.test(m[1])) return u.trim();
  if (/^data$/i.test(m[1]) && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(s)) return u.trim();
  return undefined;
}
