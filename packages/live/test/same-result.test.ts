// Phase 4 exit check 6: the same Run gives the same result with and without the live view
// (and its live frames). Watching only reads frozen events.
import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunEventBus } from '@shakedown-dev/core';
import { type RunningServer, startServer } from '@shakedown-dev/demo-marketplace';
import { runScripts, signature } from '@shakedown-dev/runner';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachLive } from '../src/index.js';

const SPEC = fileURLToPath(
  new URL(`../../../examples/demo-marketplace/${PRODUCT.specDir}`, import.meta.url),
);
let app: RunningServer;
let spec: string;
beforeAll(async () => {
  app = await startServer({ port: 0, allowReset: true });
  spec = join(await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-live-`)), PRODUCT.specDir);
  await cp(SPEC, spec, { recursive: true });
});
afterAll(async () => {
  await app?.close();
});

describe('watching never changes a Run', () => {
  it('gives identical results with and without the live view and frames', async () => {
    const run = async (watched: boolean) => {
      const events = new RunEventBus();
      const live = watched ? attachLive(events.source) : undefined;
      let frames = 0;
      if (watched) events.source.on('frame', () => frames++);
      const { result } = await runScripts({
        projectDir: spec,
        scripts: ['price-change-at-checkout'],
        baseUrl: app.url,
        outDir: await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-live-out-`)),
        mode: 'draft',
        events,
        ...(watched ? { frames: true } : {}),
      });
      const state = live?.state();
      await live?.close();
      return { result, frames, state };
    };
    const plain = await run(false);
    const watched = await run(true);
    expect(signature(watched.result)).toEqual(signature(plain.result));
    expect(watched.result.findings.map((f) => f.title)).toEqual(
      plain.result.findings.map((f) => f.title),
    );
    expect(plain.result.findings.some((f) => f.kind === 'invariant')).toBe(true);
    // The watcher really saw it: frames from both browsers, the panels and the broken rule.
    expect(watched.frames).toBeGreaterThan(0);
    expect(watched.state?.panels.map((p) => p.role).sort()).toEqual(['buyer', 'seller']);
    expect(watched.state?.panels.every((p) => p.frame?.startsWith('data:image/jpeg'))).toBe(true);
    expect(watched.state?.invariants.find((i) => i.status === 'failed')?.id).toBe(
      'charged-equals-recorded',
    );
  }, 180_000);
});

// Phase 5 exit check 5 (D60): demo pacing only slows the Run down for a recording.
describe('demo pacing never changes a Run', () => {
  it('gives identical results with and without --pace', async () => {
    const run = async (pace?: number) => {
      const t0 = performance.now();
      const { result } = await runScripts({
        projectDir: spec,
        scripts: ['price-change-at-checkout'],
        baseUrl: app.url,
        outDir: await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-pace-out-`)),
        mode: 'draft',
        ...(pace ? { pace } : {}),
      });
      return { result, ms: performance.now() - t0 };
    };
    const plain = await run();
    const paced = await run(120);
    expect(signature(paced.result)).toEqual(signature(plain.result));
    expect(paced.result.findings.map((f) => f.title)).toEqual(
      plain.result.findings.map((f) => f.title),
    );
    expect(paced.result.status).toBe(plain.result.status);
    // 18 steps at 120 ms each: the paced Run really was slower.
    // At least 18 paced steps of 120 ms each: the pacing really happened.
    expect(paced.ms).toBeGreaterThan(18 * 120);
  }, 180_000);
});
