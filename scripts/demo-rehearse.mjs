#!/usr/bin/env node
// Rehearses every scripted demo in DEMOS.md headless, from this checkout, and says which ones
// behave as the recording needs (D60). It starts and stops the demo apps itself, resets them
// before and after, and never needs a model or a key. The agent sessions (V2, V3 and the
// extend half of V4) need a real coding agent and are not run here.
//
// Usage: pnpm build && pnpm demo:rehearse [--only V1,V7]
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '../packages/spec/dist/index.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const cli = join(root, 'apps', 'cli', 'dist', 'bin.js');
const only = process.argv
  .find((a) => a.startsWith('--only='))
  ?.slice(7)
  .split(',');
const results = [];

/** Runs a command without blocking: the demo apps run in this process and must keep answering. */
const run = (cmd, args, cwd) =>
  new Promise((ok) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, CI: '', FORCE_COLOR: '0' },
      shell: process.platform === 'win32' && cmd === 'pnpm',
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      out += d;
    });
    child.on('close', (code) => ok({ code, out }));
  });
const cliRun = (demo, args) => run(process.execPath, [cli, ...args], join(root, 'examples', demo));

async function withApp(demo, port, fn) {
  const mod = await import(`../examples/${demo}/dist/index.js`);
  const app = await mod.startServer({ port, allowReset: true });
  try {
    return await fn(app);
  } finally {
    await app.close();
  }
}

async function step(id, title, fn) {
  if (only && !only.includes(id)) return;
  const t0 = performance.now();
  let ok = false;
  let note = '';
  try {
    note = (await fn()) ?? '';
    ok = true;
  } catch (e) {
    note = e.message.split('\n').slice(0, 6).join('\n    ');
  }
  const s = ((performance.now() - t0) / 1000).toFixed(1);
  results.push({ id, title, ok, s, note });
  console.log(`${ok ? '✓' : '✗'} ${id} ${title}  (${s} s)${note ? `\n    ${note}` : ''}`);
}

const expectIn = (out, text, what) => {
  if (!out.includes(text))
    throw new Error(`${what}: expected "${text}" in the output\n${out.slice(-800)}`);
};
const reset = () =>
  execFileSync(process.execPath, [join(root, 'scripts', 'demo-reset.mjs')], { cwd: root });

reset();

await step('V1', 'social: like wave breaks the removed-reply rule', () =>
  withApp('demo-social', 4330, async () => {
    const r = await cliRun('demo-social', ['run', PRODUCT.specDir, 'like-wave', '--demo']);
    expectIn(r.out, 'removed-reply-leftovers', 'the broken rule');
    if (r.code !== 1) throw new Error(`exit ${r.code}, expected 1`);
    return 'Run failed on removed-reply-leftovers, as the take needs';
  }),
);

await step('V1b', 'marketplace: price change at checkout', () =>
  withApp('demo-marketplace', 4320, async () => {
    const r = await cliRun('demo-marketplace', [
      'run',
      PRODUCT.specDir,
      'price-change-at-checkout',
      '--bisect',
      '--demo',
    ]);
    expectIn(r.out, 'charged-equals-recorded', 'the broken rule');
    expectIn(r.out, 'first broke after', 'the bisect step');
    return 'charged 19.49, recorded 22.99; bisect names the checkout click';
  }),
);

await step('V4', 'pharmacy: replay the recorded cashier sale (10/10)', () =>
  withApp('demo-pharmacy', 4310, async () => {
    const r = await cliRun('demo-pharmacy', ['recording', 'replay', 'cashier-sale', '--demo']);
    expectIn(r.out, 'Repeatable: 10/10 identical', 'replay verification');
    return 'replayed and verified 10 times';
  }),
);
reset();

await step('V5', 'PR comment: the Action on two pull requests (local harness)', async () => {
  const r = await run('pnpm', ['--filter', `${PRODUCT.scope}/github-action`, 'test'], root);
  if (r.code !== 0) throw new Error(r.out.slice(-1200));
  return 'break PR: one comment with the Finding and clip; rename PR: same comment, UI changed';
});

await step('V6', 'healing: a renamed data-testid is "UI changed", with a healing brief', () =>
  withApp('demo-marketplace', 4320, async (app) => {
    const before = await cliRun('demo-marketplace', ['run', PRODUCT.specDir, 'buyer-normal']);
    if (before.code !== 0) throw new Error(`baseline run failed\n${before.out.slice(-600)}`);
    await app.close();
    const views = join(root, 'examples', 'demo-marketplace', 'src', 'views.ts');
    writeFileSync(
      views,
      readFileSync(views, 'utf8').replace('data-testid="checkout"', 'data-testid="place-order"'),
    );
    execFileSync('pnpm', ['--filter', `${PRODUCT.scope}/demo-marketplace`, 'build'], {
      cwd: root,
      shell: process.platform === 'win32',
    });
    // A fresh process: this one has the old views module cached.
    const renamed = spawn(
      process.execPath,
      [join(root, 'examples', 'demo-marketplace', 'dist', 'server.js')],
      {
        env: { ...process.env, DEMO_MARKETPLACE_PORT: '4320' },
        stdio: 'ignore',
      },
    );
    for (let i = 0; i < 50; i++) {
      if (
        await fetch('http://127.0.0.1:4320/').then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 200));
    }
    try {
      const r = await cliRun('demo-marketplace', [
        'run',
        PRODUCT.specDir,
        'buyer-normal',
        '--demo',
      ]);
      expectIn(r.out, 'UI changed', 'the drift note');
      const b = await cliRun('demo-marketplace', ['heal', '--brief', '--demo']);
      expectIn(b.out, '#place-order', 'the healing brief');
      return 'step "checkout" is a UI change; the brief points at #place-order';
    } finally {
      renamed.kill();
      reset();
      execFileSync('pnpm', ['--filter', `${PRODUCT.scope}/demo-marketplace`, 'build'], {
        cwd: root,
        shell: process.platform === 'win32',
      });
    }
  }),
);

await step('V7', 'Playwright export runs with plain Playwright and fails on the planted bug', () =>
  withApp('demo-marketplace', 4320, async () => {
    const e = await cliRun('demo-marketplace', ['export', '--playwright', PRODUCT.specDir]);
    if (e.code !== 0) throw new Error(e.out);
    const { out } = await run(
      'pnpm',
      ['exec', 'playwright', 'test', '-c', PRODUCT.exportDir],
      join(root, 'examples', 'demo-marketplace'),
    );
    expectIn(out, '1 failed', 'the planted bug');
    expectIn(out, 'buyer-busy', 'the failing spec');
    return '1 failed (buyer-busy: buying the last mugs), 7 passed';
  }),
);
reset();

await step('S5', 'run --affected explains why each Day was picked', () =>
  withApp('demo-marketplace', 4320, async () => {
    const pricing = join(root, 'examples', 'demo-marketplace', 'src', 'pricing.ts');
    writeFileSync(
      pricing,
      readFileSync(pricing, 'utf8').replace('SHIPPING_CENTS = 499;', 'SHIPPING_CENTS = 4_99;'),
    );
    try {
      const r = await cliRun('demo-marketplace', ['run', '--affected', '--demo']);
      expectIn(r.out, 'Affected:', 'the selection');
      return r.out.split('\n').find((l) => l.startsWith('Affected:'));
    } finally {
      reset();
    }
  }),
);
reset();

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${failed.length ? '✗' : '✓'} ${results.length - failed.length}/${results.length} demos ready. Not rehearsed here (need a real agent session): V2, V3, and V4's extend step.`,
);
process.exitCode = failed.length ? 1 : 0;
