// Phase 4 exit check 1 (first half): a recording of one cashier sale on demo-pharmacy replays as
// a Day and Script that pass 10 runs out of 10, identically. The "person" here is a scripted
// session firing real DOM events through the same Recorder code the `record` command uses.
// With WRITE_RECORDING_FIXTURE=1 it also refreshes the committed teaching example
// examples/demo-pharmacy/<spec>/recordings/cashier-sale.yaml.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSecrets, loadProject } from '@shakedown-dev/core';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { createDriver, type DriverAction, type DriverSession } from '@shakedown-dev/drivers';
import { RECORDINGS_DIR, recordingYaml, startRecording } from '@shakedown-dev/recorder';
import { PRODUCT, type Recording } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replayCommand } from '../src/commands/record.js';
import type { Io } from '../src/index.js';

const DEMO = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

let demo: RunningServer;
beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
});
afterAll(async () => {
  await demo?.close();
});

/** What a cashier does for one small sale, marking the two values they know must be right. */
export async function recordCashierSale(baseUrl: string, data: Record<string, unknown>) {
  const driver = await createDriver('web', { headless: true });
  try {
    const session = await driver.openSession({
      name: 'record',
      baseUrl,
      userAgent: `${PRODUCT.name}/test`,
      timeoutMs: 5000,
      network: { checkNavigation: async () => ({ allowed: true }), beforeRequest: async () => {} },
    });
    const handle = await startRecording({
      session,
      id: 'cashier-sale',
      role: 'cashier',
      title: 'Cashier sells 2 boxes of paracetamol and checks the stock',
      baseUrl,
      startPath: '/login',
      data,
      secrets: collectSecrets(data),
      recordedBy: 'scripted session (apps/cli/test/record.test.ts)',
    });
    const act = async (s: DriverSession, a: DriverAction) => {
      const r = await s.perform(a);
      if (!r.ok) throw new Error(r.error);
    };
    const users = data.users as { cashier: { username: string; password: string } };
    await act(session, {
      kind: 'fill',
      target: { testid: 'login-username' },
      value: users.cashier.username,
    });
    await act(session, {
      kind: 'fill',
      target: { testid: 'login-password' },
      value: users.cashier.password,
    });
    await act(session, { kind: 'click', target: { testid: 'login-submit' } });
    await act(session, { kind: 'select', target: { testid: 'sell-product' }, value: 'PARA-500' });
    await act(session, { kind: 'fill', target: { testid: 'sell-qty' }, value: '2' });
    await act(session, { kind: 'click', target: { testid: 'sell-submit' } });
    await act(session, { kind: 'click', target: { testid: 'recorder-check' } });
    await act(session, { kind: 'click', target: { testid: 'sale-total' } });
    await act(session, { kind: 'click', target: { testid: 'nav-stock' } });
    await act(session, { kind: 'click', target: { testid: 'recorder-check' } });
    await act(session, { kind: 'click', target: { testid: 'stock-qty-PARA-500' } });
    await act(session, { kind: 'click', target: { testid: 'recorder-stop' } });
    const rec = await handle.done;
    await session.close();
    return rec;
  } finally {
    await driver.close();
  }
}

describe('recording a cashier sale on demo-pharmacy', () => {
  let rec: Recording;
  let spec: string;

  beforeAll(async () => {
    spec = join(
      await import('node:fs/promises').then((f) =>
        f.mkdtemp(join(tmpdir(), `${PRODUCT.slug}-rec-`)),
      ),
      PRODUCT.specDir,
    );
    await cp(join(DEMO, PRODUCT.specDir), spec, { recursive: true });
    const cfgFile = join(spec, PRODUCT.configFile);
    await writeFile(
      cfgFile,
      (await readFile(cfgFile, 'utf8')).replace('http://127.0.0.1:4310', demo.url),
    );
    const project = await loadProject(spec);
    rec = await recordCashierSale(demo.url, project.config!.data);
    await mkdir(join(spec, RECORDINGS_DIR), { recursive: true });
    await writeFile(join(spec, RECORDINGS_DIR, 'cashier-sale.yaml'), recordingYaml(rec));
    if (process.env.WRITE_RECORDING_FIXTURE === '1') {
      const out = join(DEMO, PRODUCT.specDir, RECORDINGS_DIR);
      await mkdir(out, { recursive: true });
      await writeFile(
        join(out, 'cashier-sale.yaml'),
        recordingYaml({ ...rec, recordedAt: '2026-12-12T12:00:00.000Z' }),
      );
    }
  }, 60_000);

  it('keeps references to seeded accounts, never the password', () => {
    const text = recordingYaml(rec);
    expect(text).not.toContain('demo-cashier');
    expect(rec.steps.map((s) => [s.action, s.value])).toEqual([
      ['goto', undefined],
      ['fill', '${data.users.cashier.username}'],
      ['fill', '${data.users.cashier.password}'],
      ['click', undefined],
      ['select', 'PARA-500'],
      ['fill', '2'],
      ['click', undefined],
      ['click', undefined],
    ]);
    expect(rec.checks.map((c) => [c.target, c.value])).toEqual([
      [{ testid: 'sale-total' }, '50.00'],
      [{ testid: 'stock-qty-PARA-500' }, '48'],
    ]);
  });

  it('replays as a Day and Script that pass 10/10, identically', async () => {
    const out: string[] = [];
    const io: Io = { out: (l) => out.push(l), err: (l) => out.push(l), cwd: join(spec, '..') };
    const t0 = performance.now();
    const code = await replayCommand(
      'cashier-sale',
      { dir: PRODUCT.specDir, force: false, verify: 10 },
      io,
    );
    const seconds = Math.round((performance.now() - t0) / 100) / 10;
    expect(out.join('\n')).toContain('✓ Repeatable: 10/10 identical.');
    expect(code).toBe(0);
    console.log(`replay --verify 10 of the recorded cashier sale: ${seconds}s`);
  }, 180_000);
});
