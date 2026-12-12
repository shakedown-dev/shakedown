// Failure clips (D58): the last seconds of each failed Shift's screen as a GIF, from the live
// screencast; watching only, so the Run's result is the same with and without clips.
import { cp, mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type RunningServer, startServer } from '@shakedown-dev/demo-marketplace';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClipBuffer, encodeGif, runScripts, signature } from '../src/index.js';

const SPEC = fileURLToPath(
  new URL(`../../../examples/demo-marketplace/${PRODUCT.specDir}`, import.meta.url),
);
let app: RunningServer;
let spec: string;
beforeAll(async () => {
  app = await startServer({ port: 0, allowReset: true });
  spec = join(await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-clip-`)), PRODUCT.specDir);
  await cp(SPEC, spec, { recursive: true });
});
afterAll(async () => {
  await app?.close();
});

const isGif = (b: Buffer) => b.subarray(0, 6).toString('latin1') === 'GIF89a' && b.at(-1) === 0x3b;

describe('GIF encoder', () => {
  it('writes a valid looping GIF, storing only changed pixels after the first frame', () => {
    const frame = (shade: number) => {
      const data = new Uint8Array(40 * 30 * 4).fill(255);
      for (let i = 0; i < 10 * 4; i += 4) data[i] = shade; // a few pixels differ
      return { width: 40, height: 30, data };
    };
    const one = Buffer.from(encodeGif([{ image: frame(0), delayMs: 100 }]));
    const many = Buffer.from(
      encodeGif(Array.from({ length: 20 }, (_, i) => ({ image: frame(i * 10), delayMs: 100 }))),
    );
    expect(isGif(one)).toBe(true);
    expect(isGif(many)).toBe(true);
    expect(many.toString('latin1')).toContain('NETSCAPE2.0');
    // 19 more frames that each change a handful of pixels cost little.
    expect(many.length).toBeLessThan(one.length * 6);
  });

  it('keeps only the last seconds, plus the frame on screen when they start', () => {
    const b = new ClipBuffer();
    for (let t = 0; t <= 20_000; t += 1000) b.push({ t, data: String(t) });
    expect(b.frames[0]?.t).toBe(12_000);
    expect(b.frames.at(-1)?.t).toBe(20_000);
  });
});

describe('failure clips', () => {
  it('writes a clip per UI Shift when a business rule breaks, and changes no result', async () => {
    const run = (clips: boolean) =>
      runScripts({
        projectDir: spec,
        scripts: ['price-change-at-checkout'],
        baseUrl: app.url,
        outDir: join(tmpdir(), `${PRODUCT.slug}-clip-out-${clips}-${Date.now()}`),
        mode: 'draft',
        ...(clips ? { clips: true } : {}),
      });
    const plain = await run(false);
    const clipped = await run(true);
    expect(signature(clipped.result)).toEqual(signature(plain.result));
    expect(clipped.result.status).toBe(plain.result.status);
    expect(plain.result.shifts.every((s) => !s.clip)).toBe(true);
    const clips = clipped.result.shifts.map((s) => s.clip).filter(Boolean) as string[];
    expect(clips).toHaveLength(2);
    for (const c of clips) {
      const bytes = await readFile(join(clipped.runDir, c));
      expect(isGif(bytes)).toBe(true);
      expect((await stat(join(clipped.runDir, c))).size).toBeLessThan(3_000_000);
    }
    const inv = clipped.result.findings.find((f) => f.kind === 'invariant');
    expect(inv?.evidence.filter((e) => e.endsWith('clip.gif'))).toHaveLength(2);
  }, 120_000);
});
