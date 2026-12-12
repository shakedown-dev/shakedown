// Bisect (D56): for each of the three planted collisions, replaying the multi-user Day with a
// probe after every tick finds the first step after which the rule is broken, the same way
// every time. The result is cached by the Run's inputs.
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as marketplace from '@shakedown-dev/demo-marketplace';
import * as pharmacy from '@shakedown-dev/demo-pharmacy';
import * as social from '@shakedown-dev/demo-social';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bisectInvariants } from '../src/index.js';
import { addBusyEvening } from './pharmacy-busy.js';

const exec = promisify(execFile);
const demoSpec = (name: string) =>
  fileURLToPath(new URL(`../../../examples/${name}/${PRODUCT.specDir}`, import.meta.url));

interface App {
  url: string;
  close(): Promise<void>;
}
const apps: Record<string, App> = {};
beforeAll(async () => {
  apps.pharmacy = await pharmacy.startServer({ port: 0, allowReset: true });
  apps.marketplace = await marketplace.startServer({ port: 0, allowReset: true });
  apps.social = await social.startServer({ port: 0, allowReset: true });
});
afterAll(async () => {
  for (const a of Object.values(apps)) await a.close();
});

async function copy(name: string) {
  const root = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-bisect-`));
  await cp(demoSpec(name), join(root, PRODUCT.specDir), { recursive: true });
  if (name === 'demo-pharmacy') await addBusyEvening(join(root, PRODUCT.specDir));
  return root;
}

const CASES = [
  {
    app: 'pharmacy',
    demo: 'demo-pharmacy',
    day: 'busy-evening',
    invariant: 'stock-non-negative',
    // The sale during the open delivery takes stock below zero.
    breaks: { shift: 'cashier/cashier-busy', stepId: 'submit-sale' },
  },
  {
    app: 'marketplace',
    demo: 'demo-marketplace',
    day: 'price-change-at-checkout',
    invariant: 'charged-equals-recorded',
    // Checkout after the price change records the new price but charges the old one.
    breaks: { shift: 'buyer/price-change-at-checkout-buyer', stepId: 'checkout' },
  },
  {
    app: 'social',
    demo: 'demo-social',
    day: 'like-wave',
    invariant: 'removed-reply-leftovers',
    // A follower's like lands on the reply the moderator already removed.
    breaks: { shift: /^follower#\d+\/like-wave-follower$/, stepId: 'like' },
  },
] as const;

describe('bisect finds the first breaking tick', () => {
  for (const c of CASES) {
    it(`${c.demo}: ${c.invariant}`, async () => {
      const root = await copy(c.demo);
      const run = () =>
        bisectInvariants({
          projectDir: join(root, PRODUCT.specDir),
          day: c.day,
          invariants: [c.invariant],
          baseUrl: apps[c.app]?.url,
          outDir: join(root, 'runs'),
          mode: 'draft',
        });
      const first = await run();
      const r = first.records.find((x) => x.invariant === c.invariant);
      expect(r?.firstBrokenTick).toBeGreaterThan(0);
      expect(r?.lastPassedTick).toBe((r?.firstBrokenTick ?? 0) - 1);
      expect(r?.step?.stepId).toBe(c.breaks.stepId);
      expect(r?.step?.shift).toMatch(c.breaks.shift);
      // Exact replay: the same tick and step again.
      const second = await run();
      const r2 = second.records.find((x) => x.invariant === c.invariant);
      expect(r2?.firstBrokenTick).toBe(r?.firstBrokenTick);
      expect(r2?.step).toEqual(r?.step);
    }, 180_000);
  }
});

describe('bisect cache', () => {
  it('reuses a result for the same inputs and replays after the app changes', async () => {
    const root = await copy('demo-pharmacy');
    const git = (...a: string[]) => exec('git', a, { cwd: root });
    await git('init', '-q');
    await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
    await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
    const opts = {
      projectDir: join(root, PRODUCT.specDir),
      day: 'busy-evening',
      invariants: ['stock-non-negative'],
      baseUrl: apps.pharmacy?.url,
      outDir: join(tmpdir(), `${PRODUCT.slug}-bisect-runs-${Date.now()}`),
      mode: 'draft' as const,
    };
    const a = await bisectInvariants(opts);
    expect(a.cached).toBe(false);
    const b = await bisectInvariants(opts);
    expect(b.cached).toBe(true);
    expect(b.records).toEqual(a.records);
    expect(await readdir(join(root, PRODUCT.stateDir, 'bisect'))).toHaveLength(1);
    // A changed app file changes the key.
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(root, 'app.js'), '// changed\n');
    const c = await bisectInvariants(opts);
    expect(c.cached).toBe(false);
  }, 180_000);
});
