// "Needs a look" (D40): a failing check against an expected value nobody cited or confirmed is
// reported apart from Findings and never fails the Run. Real browser, demo-pharmacy app.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { confirmExpectations } from '@shakedown-dev/core';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScripts } from '../src/index.js';
import { copyDemoSpec, tempDir } from './helpers.js';

let demo: RunningServer;
beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
});
afterAll(async () => {
  await demo?.close();
});

/**
 * A model wrote a wrong expectation: 2 boxes at 25.00 "cost 55.00", with no source. The app is
 * right (50.00). The Script checks the Day's value, as compiled Scripts do.
 */
async function wrongUncitedExpectation(): Promise<string> {
  const dir = await copyDemoSpec();
  const dayFile = join(dir, 'days', 'normal-morning.yaml');
  const day = (await readFile(dayFile, 'utf8')).replace(
    /        says: 2 boxes at 25\.00 cost 50\.00; no discount below 10 units\n        value: "50\.00"\n        source:\s*\{\s*kind: code,\s*ref: "src\/pricing\.ts:11-15",\s*quote: "(?:[^"\\]|\\.)*",?\s*\}/,
    `        says: 2 boxes at 25.00 cost 55.00 with the service fee
        value: "55.00"`,
  );
  expect(day).toContain('55.00 with the service fee');
  await writeFile(dayFile, day);
  const scriptFile = join(dir, 'scripts', 'cashier-small-sale.yaml');
  await writeFile(
    scriptFile,
    (await readFile(scriptFile, 'utf8')).replace('text: "50.00"', 'text: "55.00"'),
  );
  return dir;
}

const run = async (dir: string) =>
  runScripts({
    projectDir: dir,
    scripts: ['cashier-small-sale'],
    baseUrl: demo.url,
    outDir: await tempDir(),
    mode: 'draft',
  });

describe('a wrong expectation written by a model', () => {
  it('shows up as "Needs a look", never as a Finding, and the Run still passes', async () => {
    const dir = await wrongUncitedExpectation();
    const { result } = await run(dir);
    expect(result.findings).toEqual([]);
    expect(result.status).toBe('passed');
    expect(result.needsLook).toHaveLength(1);
    const look = result.needsLook[0];
    expect(look).toMatchObject({
      stepId: 'total-is-right',
      day: 'normal-morning',
      dayStep: 'small-sale',
      expectation: { id: 'small-sale-total', value: '55.00' },
      expected: '55.00',
      actual: '50.00',
    });
    const steps = result.shifts[0]?.steps ?? [];
    expect(steps.find((s) => s.id === 'total-is-right')?.status).toBe('needs-look');
    // The Shift carries on after a "Needs a look": later checks still run.
    expect(steps.find((s) => s.id === 'stock-went-down')?.status).toBe('passed');
  });

  it('becomes a Finding once a human confirms the (wrong) value', async () => {
    const dir = await wrongUncitedExpectation();
    const done = await confirmExpectations(
      join(dir, 'days', 'normal-morning.yaml'),
      ['small-sale-total'],
      'Ana Reviewer <ana@example.test>',
    );
    expect(done).toEqual(['small-sale-total']);
    const { result } = await run(dir);
    expect(result.needsLook).toEqual([]);
    expect(result.status).toBe('failed');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.stepId).toBe('total-is-right');
  });

  it('a missing element is never "Needs a look", even on an unconfirmed expectation', async () => {
    const dir = await wrongUncitedExpectation();
    const scriptFile = join(dir, 'scripts', 'cashier-small-sale.yaml');
    await writeFile(
      scriptFile,
      (await readFile(scriptFile, 'utf8')).replace(
        'target: { testid: sale-total },',
        'target: { testid: sale-total-gone },',
      ),
    );
    const { result } = await run(dir);
    expect(result.needsLook).toEqual([]);
    expect(result.findings).toHaveLength(1);
  });
});
