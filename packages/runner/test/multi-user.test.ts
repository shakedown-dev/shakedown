// Multi-user Runs (D25, D26, D50, D51) on demo-pharmacy: a stock manager and a cashier share one
// world, ordered by the shift clock; the stock invariant catches the planted collision, the
// same way every time, and never in a single-role Run.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RunEventBus } from '@shakedown-dev/core';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScripts, verifyRuns } from '../src/index.js';
import { copyDemoSpec, tempDir } from './helpers.js';

let demo: RunningServer;
let spec: string;

const LOGIN = (role: string) => `
  - { id: open-login, dayStep: login-${role}, action: goto, url: /login }
  - { id: fill-username, dayStep: login-${role}, action: fill, target: { testid: login-username }, value: "\${data.users.${role}.username}" }
  - { id: fill-password, dayStep: login-${role}, action: fill, target: { testid: login-password }, value: "\${data.users.${role}.password}" }
  - { id: submit-login, dayStep: login-${role}, action: click, target: { testid: login-submit } }`;

export const BUSY_DAY = `kind: Day
version: 1
id: busy-evening
title: Busy Thursday evening
roles: [cashier, stock_manager]
steps:
  - { id: login-stock_manager, role: stock_manager, description: Signs in. }
  - { id: open-delivery, role: stock_manager, description: "Opens the vitamin C delivery (20 expected), not counted yet.", routes: [POST /receipts] }
  - { id: login-cashier, role: cashier, description: Signs in. }
  - id: sell-during-receipt
    role: cashier
    description: Sells 10 boxes of vitamin C while the delivery is still open.
    routes: [POST /sales]
  - { id: confirm-short-delivery, role: stock_manager, description: "Only 3 boxes arrived; confirms 3.", routes: [POST /receipts/:id/confirm] }
timeline:
  - { name: receipt-open, by: stock_manager, after: open-delivery, unblocks: [{ role: cashier, before: sell-during-receipt }] }
  - { name: sale-done, by: cashier, after: sell-during-receipt, unblocks: [{ role: stock_manager, before: confirm-short-delivery }] }
`;

export const STOCK_SCRIPT = `kind: Script
version: 1
id: stock-manager-busy
role: stock_manager
day: busy-evening
steps:${LOGIN('stock_manager')}
  - { id: open-receive, dayStep: open-delivery, action: goto, url: /receive }
  - { id: fill-supplier, dayStep: open-delivery, action: fill, target: { testid: receive-supplier }, value: Nile Pharma }
  - { id: pick-product, dayStep: open-delivery, action: select, target: { testid: receive-product }, value: VITC-1000 }
  - { id: fill-expected, dayStep: open-delivery, action: fill, target: { testid: receive-expected-qty }, value: "20" }
  - { id: open-receipt, dayStep: open-delivery, action: click, target: { testid: receive-open } }
  - { id: receipt-open, dayStep: open-delivery, action: signal, name: receipt-open }
  - { id: wait-sale, dayStep: confirm-short-delivery, action: waitFor, signal: sale-done }
  - { id: fill-received, dayStep: confirm-short-delivery, action: fill, target: { testid: receipt-received-qty }, value: "3" }
  - { id: confirm, dayStep: confirm-short-delivery, action: click, target: { testid: receipt-confirm } }
`;

export const CASHIER_SCRIPT = `kind: Script
version: 1
id: cashier-busy
role: cashier
day: busy-evening
steps:${LOGIN('cashier')}
  - { id: wait-receipt, dayStep: sell-during-receipt, action: waitFor, signal: receipt-open }
  - { id: pick-product, dayStep: sell-during-receipt, action: select, target: { testid: sell-product }, value: VITC-1000 }
  - { id: fill-qty, dayStep: sell-during-receipt, action: fill, target: { testid: sell-qty }, value: "10" }
  - { id: submit-sale, dayStep: sell-during-receipt, action: click, target: { testid: sell-submit } }
  - { id: sale-done, dayStep: sell-during-receipt, action: signal, name: sale-done }
`;

beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
  spec = await copyDemoSpec();
  await writeFile(join(spec, 'days', 'busy-evening.yaml'), BUSY_DAY);
  await mkdir(join(spec, 'scripts'), { recursive: true });
  await writeFile(join(spec, 'scripts', 'stock-manager-busy.yaml'), STOCK_SCRIPT);
  await writeFile(join(spec, 'scripts', 'cashier-busy.yaml'), CASHIER_SCRIPT);
});
afterAll(async () => {
  await demo?.close();
});

const run = async (scripts: string[], events?: RunEventBus) =>
  runScripts({
    projectDir: spec,
    scripts,
    baseUrl: demo.url,
    outDir: await tempDir(),
    mode: 'draft',
    ...(events ? { events } : {}),
  });

describe('a multi-user Run on the shift clock', () => {
  it('runs both Roles in one world, in scheduled order, and the invariant names the bug', async () => {
    const events = new RunEventBus();
    const order: string[] = [];
    const unsub = events.on('step:start', (e) =>
      order.push(`${e.tick} ${e.shift.split('/')[0]} ${e.stepId}`),
    );
    const { result, runDir } = await run(['busy-evening'], events);
    unsub();
    expect(result.worlds).toEqual([
      {
        id: 'busy-evening',
        day: 'busy-evening',
        shifts: ['cashier/cashier-busy', 'stock_manager/stock-manager-busy'],
      },
    ]);
    // The cashier sells only after the receipt is open; the stock manager confirms after the sale.
    const at = (who: string, step: string) => order.findIndex((l) => l.endsWith(`${who} ${step}`));
    expect(at('cashier', 'submit-sale')).toBeGreaterThan(at('stock_manager', 'open-receipt'));
    expect(at('stock_manager', 'confirm')).toBeGreaterThan(at('cashier', 'submit-sale'));
    expect(result.status).toBe('failed');
    const broken = result.findings.filter((f) => f.kind === 'invariant');
    expect(broken.map((f) => f.title)).toEqual([
      'Invariant "stock-non-negative" broken at sale-done: No product may ever have negative stock on hand.',
      'Invariant "stock-non-negative" broken at end: No product may ever have negative stock on hand.',
    ]);
    expect(broken[0]!.message).toContain('onHand = -5');
    expect(broken[1]!.message).toContain('onHand = -2');
    const checks = result.invariants!;
    expect(checks.map((c) => `${c.checkpoint}:${c.status}`)).toEqual([
      'sale-done:failed',
      'end:failed',
    ]);
    const evidence = JSON.parse(await readFile(join(runDir, checks[0]!.evidence!), 'utf8'));
    expect(evidence.violations[0].actual).toBe(-5);
    // Every Shift itself passed: only the shared state is wrong.
    expect(result.shifts.map((s) => s.status)).toEqual(['passed', 'passed']);
    const wait = result.shifts[1]!.steps.find((s) => s.id === 'wait-sale')!;
    expect(wait.note).toMatch(
      /waited for signal "sale-done" \(reached by cashier\/cashier-busy at tick \d+\)/,
    );
  });

  it('never catches it in single-role Runs', async () => {
    const { result } = await run(['cashier-busy']);
    const alone = await run(['stock-manager-busy']);
    for (const r of [result, alone.result]) {
      expect(r.findings.filter((f) => f.kind === 'invariant')).toEqual([]);
      expect(r.invariants!.every((c) => c.status === 'passed')).toBe(true);
    }
    // Two Scripts of the same multi-user Day, run by id, are still one world.
    const both = await run(['cashier-busy', 'stock-manager-busy']);
    expect(both.result.worlds).toHaveLength(1);
  });

  it('is identical over 10 runs', async () => {
    const v = await verifyRuns(
      {
        projectDir: spec,
        scripts: ['busy-evening'],
        baseUrl: demo.url,
        outDir: await tempDir(),
        mode: 'draft',
      },
      10,
    );
    expect(v.stable).toBe(true);
    expect(v.baseline.findings.filter((f) => f.kind === 'invariant')).toHaveLength(2);
  }, 240_000);
});

describe('an invariant nobody cited or confirmed (D50)', () => {
  it('fails as "Needs a look", not a Finding, until a human confirms it', async () => {
    const { confirmInvariant, loadProject } = await import('@shakedown-dev/core');
    const own = await copyDemoSpec();
    await writeFile(join(own, 'days', 'busy-evening.yaml'), BUSY_DAY);
    await writeFile(join(own, 'scripts', 'stock-manager-busy.yaml'), STOCK_SCRIPT);
    await writeFile(join(own, 'scripts', 'cashier-busy.yaml'), CASHIER_SCRIPT);
    // What a model might write: the right rule, but citing nothing.
    const file = join(own, 'invariants', 'stock-non-negative.yaml');
    await writeFile(
      file,
      `kind: Invariant
version: 1
id: stock-non-negative
description: Stock on hand never goes below zero.
probe: { type: http, method: GET, path: /api/stock, select: products }
assert:
  every: { field: onHand, op: gte, value: 0 }
checkpoints: [end]
`,
    );
    const go = async () =>
      runScripts({
        projectDir: own,
        scripts: ['busy-evening'],
        baseUrl: demo.url,
        outDir: await tempDir(),
        mode: 'draft',
      });
    const before = (await go()).result;
    expect(before.invariants).toEqual([
      expect.objectContaining({
        id: 'stock-non-negative',
        checkpoint: 'end',
        state: 'unconfirmed',
        status: 'needs-look',
      }),
    ]);
    expect(before.findings.filter((f) => f.kind === 'invariant')).toEqual([]);
    expect(before.status).toBe('passed');

    expect(await confirmInvariant(file, 'Ada <ada@example.com>')).toBe(true);
    expect((await loadProject(own)).invariants.get('stock-non-negative')?.confirmedBy).toBe(
      'Ada <ada@example.com>',
    );
    const after = (await go()).result;
    expect(after.invariants![0]).toMatchObject({ state: 'confirmed', status: 'failed' });
    expect(after.findings.filter((f) => f.kind === 'invariant')).toHaveLength(1);
    expect(after.status).toBe('failed');
  }, 120_000);
});
