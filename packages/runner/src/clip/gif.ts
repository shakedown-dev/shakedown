import type { Rgba } from './png.js';

/**
 * A small animated-GIF encoder for failure clips (D58), no dependencies. One palette for the
 * whole clip (median cut over sampled pixels, 255 colors plus one transparent index), and each
 * frame after the first stores only the pixels that changed: a UI clip is mostly still, so the
 * file stays small. GIF plays inline everywhere on GitHub.
 */

interface Box {
  colors: number[];
}

function medianCut(colors: number[], max: number): number[] {
  const boxes: Box[] = [{ colors }];
  const range = (c: number[], shift: number) => {
    let lo = 255;
    let hi = 0;
    for (const x of c) {
      const v = (x >> shift) & 0xff;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  };
  while (boxes.length < max) {
    let pick = -1;
    let best = 0;
    for (const [i, b] of boxes.entries()) {
      if (b.colors.length < 2) continue;
      const r = Math.max(range(b.colors, 16), range(b.colors, 8), range(b.colors, 0));
      if (r > best) {
        best = r;
        pick = i;
      }
    }
    if (pick < 0) break;
    const box = boxes[pick] as Box;
    const rr = range(box.colors, 16);
    const rg = range(box.colors, 8);
    const rb = range(box.colors, 0);
    const shift = rr >= rg && rr >= rb ? 16 : rg >= rb ? 8 : 0;
    box.colors.sort((a, b) => ((a >> shift) & 0xff) - ((b >> shift) & 0xff));
    const mid = box.colors.length >> 1;
    boxes.splice(pick, 1, { colors: box.colors.slice(0, mid) }, { colors: box.colors.slice(mid) });
  }
  return boxes.map((b) => {
    let r = 0;
    let g = 0;
    let bl = 0;
    for (const c of b.colors) {
      r += (c >> 16) & 0xff;
      g += (c >> 8) & 0xff;
      bl += c & 0xff;
    }
    const n = b.colors.length || 1;
    return (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(bl / n);
  });
}

const rgbAt = (img: Rgba, i: number) =>
  ((img.data[i * 4] ?? 0) << 16) | ((img.data[i * 4 + 1] ?? 0) << 8) | (img.data[i * 4 + 2] ?? 0);

/** Byte writer with GIF's little-endian words. */
class Out {
  parts: number[] = [];
  byte(b: number) {
    this.parts.push(b & 0xff);
  }
  word(w: number) {
    this.byte(w);
    this.byte(w >> 8);
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.byte(b[i] ?? 0);
  }
  text(s: string) {
    for (const c of s) this.byte(c.charCodeAt(0));
  }
}

/** GIF LZW: variable-width codes from 9 bits, packed LSB first, in sub-blocks of 255. */
function lzw(indices: Uint8Array, minCodeSize: number, out: Out) {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let size = minCodeSize + 1;
  let next = end + 1;
  let dict = new Map<number, number>();
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      bytes.push(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  };
  emit(clear);
  let prefix = indices[0] ?? 0;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] ?? 0;
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      size = minCodeSize + 1;
      next = end + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(end);
  if (bits > 0) bytes.push(acc & 0xff);
  out.byte(minCodeSize);
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.byte(chunk.length);
    out.bytes(chunk);
  }
  out.byte(0);
}

export interface GifFrame {
  image: Rgba;
  /** How long this frame shows, in milliseconds. */
  delayMs: number;
}

/** Encodes frames of the same size as one looping GIF. */
export function encodeGif(frames: GifFrame[]): Uint8Array {
  const first = frames[0];
  if (!first) throw new Error('no frames');
  const { width, height } = first.image;
  const pixels = width * height;
  // Palette from a sample of every frame's pixels.
  const sample: number[] = [];
  const step = Math.max(1, Math.floor((pixels * frames.length) / 60_000));
  for (const f of frames) for (let i = 0; i < pixels; i += step) sample.push(rgbAt(f.image, i));
  const palette = medianCut(sample, 255);
  const TRANSPARENT = 255;
  const cache = new Map<number, number>();
  const nearest = (c: number) => {
    const hit = cache.get(c);
    if (hit !== undefined) return hit;
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    let best = 0;
    let dist = Number.POSITIVE_INFINITY;
    for (const [i, p] of palette.entries()) {
      const dr = r - ((p >> 16) & 0xff);
      const dg = g - ((p >> 8) & 0xff);
      const db = b - (p & 0xff);
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    cache.set(c, best);
    return best;
  };

  const out = new Out();
  out.text('GIF89a');
  out.word(width);
  out.word(height);
  out.byte(0xf7); // global color table, 8 bits, 256 entries
  out.byte(0);
  out.byte(0);
  for (let i = 0; i < 256; i++) {
    const p = palette[i] ?? 0;
    out.byte(p >> 16);
    out.byte(p >> 8);
    out.byte(p);
  }
  out.bytes([0x21, 0xff, 0x0b]);
  out.text('NETSCAPE2.0');
  out.bytes([3, 1, 0, 0, 0]); // loop forever

  let previous: Uint8Array | undefined;
  for (const f of frames) {
    const idx = new Uint8Array(pixels);
    for (let i = 0; i < pixels; i++) idx[i] = nearest(rgbAt(f.image, i));
    const shown = idx.slice();
    let transparent = false;
    if (previous) {
      for (let i = 0; i < pixels; i++)
        if (idx[i] === previous[i]) {
          idx[i] = TRANSPARENT;
          transparent = true;
        }
    }
    out.bytes([0x21, 0xf9, 4, (1 << 2) | (transparent ? 1 : 0)]); // keep previous frame
    out.word(Math.max(2, Math.round(f.delayMs / 10)));
    out.byte(TRANSPARENT);
    out.byte(0);
    out.byte(0x2c);
    out.word(0);
    out.word(0);
    out.word(width);
    out.word(height);
    out.byte(0);
    lzw(idx, 8, out);
    previous = shown;
  }
  out.byte(0x3b);
  return Uint8Array.from(out.parts);
}
