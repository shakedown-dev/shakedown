import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { encodeGif, type GifFrame } from './gif.js';
import { decodePng } from './png.js';

export { encodeGif, type GifFrame } from './gif.js';
export { decodePng, type Rgba } from './png.js';

/** How far back a failure clip reaches, and how long its last frame holds (D58). */
export const CLIP_WINDOW_MS = 8000;
export const CLIP_HOLD_MS = 2000;
/** A clip replays each distinct screen for at least this long, so fast steps stay readable. */
const MIN_FRAME_MS = 400;
const MAX_FRAME_MS = 1500;
/** At most this many screens per clip: the last ones before the failure. */
const MAX_FRAMES = 40;

export interface ClipFrame {
  /** Milliseconds (monotonic) when the frame arrived. */
  t: number;
  /** Base64 PNG. */
  data: string;
}

/**
 * Keeps the last few seconds of a Shift's screen (D58), in memory only. The frame on screen
 * when the window starts is kept too, so the clip never opens on a blank.
 */
export class ClipBuffer {
  readonly frames: ClipFrame[] = [];
  push(frame: ClipFrame): void {
    this.frames.push(frame);
    const from = frame.t - CLIP_WINDOW_MS;
    while (this.frames.length > 1 && (this.frames[1]?.t ?? 0) <= from) this.frames.shift();
  }
}

/**
 * Writes a GIF of the buffer's frames: each distinct screen once, shown for its real time
 * clamped to MIN_FRAME_MS..MAX_FRAME_MS (a fast Shift is replayed slower than it ran, a slow one
 * faster), sized like the first frame, with the last frame held. False when there is nothing.
 */
/** Where a clip's poster (its last frame, PNG) is written: next to the GIF. */
export const posterPath = (gif: string) => gif.replace(/\.gif$/, '.png');

export async function writeClip(frames: readonly ClipFrame[], path: string): Promise<boolean> {
  const distinct: ClipFrame[] = [];
  for (const f of frames) if (distinct.at(-1)?.data !== f.data) distinct.push(f);
  const kept = distinct.slice(-MAX_FRAMES);
  const images = kept.map((f) => decodePng(Buffer.from(f.data, 'base64')));
  const first = images.at(-1);
  if (!first) return false;
  const gifFrames: GifFrame[] = [];
  for (const [i, image] of images.entries()) {
    if (image.width !== first.width || image.height !== first.height) continue;
    const next = kept[i + 1];
    const gap = next ? next.t - (kept[i]?.t ?? 0) : CLIP_HOLD_MS;
    const delayMs = next ? Math.min(MAX_FRAME_MS, Math.max(MIN_FRAME_MS, gap)) : CLIP_HOLD_MS;
    gifFrames.push({ image, delayMs });
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, encodeGif(gifFrames));
  // The still beside it (D63): the last frame, the moment the clip ends on, as the poster.
  const last = kept.at(-1);
  if (last) await writeFile(posterPath(path), Buffer.from(last.data, 'base64'));
  return true;
}
