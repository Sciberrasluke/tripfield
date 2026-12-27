import type { GlyphBucket } from './types';

/** Atlas charset (<= 64 glyphs, 8×8 grid, cell 256 px). Uppercase only; unknown -> space. */
export const GLYPH_CHARS = ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+X/%<>=_#[]()*?';
export const GLYPH_COLS = 8;
export const GLYPH_ROWS = 8;

const CHAR_INDEX = new Map<string, number>();
for (let i = 0; i < GLYPH_CHARS.length; i++) CHAR_INDEX.set(GLYPH_CHARS[i], i);

/** Map a character to its atlas cell index (0..63). */
export function glyphCode(ch: string): number {
  if (!ch) return 0;
  const up = ch.toUpperCase();
  const hit = CHAR_INDEX.get(up);
  if (hit !== undefined) return hit;
  if (up === '°' || up === 'O') return CHAR_INDEX.get('0') ?? 0;
  if (up === '×' || up === '·') return CHAR_INDEX.get('X') ?? 0;
  return CHAR_INDEX.get('?') ?? 0;
}

const CORNERS: readonly [number, number][] = [
  [-1, -1], [1, -1], [1, 1],
  [-1, -1], [1, 1], [-1, 1],
];

/**
 * Collects 3D billboard glyph quads. Each add() places one character at a world centre;
 * text helpers lay strings along a direction at a fixed height (world units).
 */
export class GlyphBuilder {
  private centers: number[] = [];
  private corners: number[] = [];
  private sizes: number[] = [];
  private chars: number[] = [];
  private alts: number[] = [];
  private bright: number[] = [];
  private accent: number[] = [];
  private times: number[] = [];

  add(ch: string, alt: string | undefined, x: number, y: number, z: number, size: number, bright: number, accent: number, time: number): void {
    const c = glyphCode(ch);
    const a = alt && alt.length > 0 ? glyphCode(alt) : c;
    for (const [cx, cy] of CORNERS) {
      this.centers.push(x, y, z);
      this.corners.push(cx, cy);
      this.sizes.push(size);
      this.chars.push(c);
      this.alts.push(a);
      this.bright.push(bright);
      this.accent.push(accent);
      this.times.push(time);
    }
  }

  /**
   * Lay out a string along a world direction (unit vector ux,uy,uz) centred on (x,y,z).
   * `advance` is the spacing between glyph centres (world units); characters not in the atlas fall
   * back to a space. `altText` supplies alternate characters shown on beats (per position).
   */
  string(
    text: string, altText: string | undefined,
    x: number, y: number, z: number,
    ux: number, uy: number, uz: number,
    advance: number, size: number, bright: number, accent: number, time: number,
  ): void {
    const n = text.length;
    if (n === 0) return;
    const start = -(n - 1) / 2;
    for (let i = 0; i < n; i++) {
      const f = start + i;
      this.add(
        text[i], altText ? altText[i % altText.length] : undefined,
        x + ux * advance * f, y + uy * advance * f, z + uz * advance * f,
        size, bright, accent, time,
      );
    }
  }

  /** Vertical string (top to bottom) at a point. */
  column(text: string, altText: string | undefined, x: number, y: number, z: number, step: number, size: number, bright: number, accent: number, time: number): void {
    this.string(text, altText, x, y, z, 0, -1, 0, step, size, bright, accent, time);
  }

  count(): number {
    return this.chars.length / 6;
  }

  build(): GlyphBucket {
    return {
      centers: new Float32Array(this.centers),
      corners: new Float32Array(this.corners),
      sizes: new Float32Array(this.sizes),
      chars: new Float32Array(this.chars),
      alts: new Float32Array(this.alts),
      bright: new Float32Array(this.bright),
      accent: new Float32Array(this.accent),
      times: new Float32Array(this.times),
    };
  }
}
