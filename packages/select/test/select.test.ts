/**
 * Change-aware selection on demo-marketplace, with real git diffs (exit check 2 of Phase 3).
 * Each sample is a small, realistic change; the expected Days are what a reviewer would pick.
 * The samples are documented in docs/select.md.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from '@shakedown-dev/core';
import { PRODUCT, type ProductMap, parseSpec } from '@shakedown-dev/spec';
import { beforeAll, describe, expect, it } from 'vitest';
import { changedFiles, explainSelection, parseUnifiedDiff, selectAffected } from '../src/index.js';

const MARKET = fileURLToPath(new URL('../../../examples/demo-marketplace', import.meta.url));
let base: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args],
    {
      cwd,
      encoding: 'utf8',
    },
  );

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-select-`));
  await cp(MARKET, base, {
    recursive: true,
    filter: (src) => !/node_modules|[\\/]dist$/.test(src) && basename(src) !== PRODUCT.stateDir,
  });
  git(base, 'init', '-q');
  git(base, 'add', '-A');
  git(base, 'commit', '-q', '-m', 'base');
});

/** Applies edits to a fresh clone of the base repo and selects. */
async function selectFor(edits: Record<string, (text: string) => string>) {
  const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-select-`));
  git(repo, 'clone', '-q', base, '.');
  for (const [file, edit] of Object.entries(edits)) {
    const path = join(repo, file);
    const before = await readFile(path, 'utf8').catch(() => '');
    const after = edit(before);
    if (after === before) throw new Error(`edit to ${file} changed nothing`);
    await writeFile(path, after);
  }
  const project = await loadProject(join(repo, PRODUCT.specDir));
  const mapText = await readFile(join(repo, PRODUCT.specDir, 'product-map.yaml'), 'utf8');
  const map = parseSpec(mapText, 'product-map.yaml');
  const sel = await selectAffected({
    repoRoot: repo,
    project,
    ...(map.ok && map.document.kind === 'ProductMap'
      ? { productMap: map.document.value as ProductMap }
      : {}),
    changes: await changedFiles({ repoRoot: repo }),
  });
  return { sel, days: sel.days.map((d) => d.id).sort(), text: explainSelection(sel) };
}

const ALL = [
  'admin-busy',
  'admin-normal',
  'buyer-busy',
  'buyer-normal',
  'price-change-at-checkout',
  'seller-busy',
  'seller-normal',
];

describe('run --affected picks the right Days', () => {
  it('1. free-shipping threshold in pricing.ts: the buyer Days and the collision Day', async () => {
    const { days, text } = await selectFor({
      'src/pricing.ts': (t) =>
        t.replace('FREE_SHIPPING_FROM_CENTS = 5000', 'FREE_SHIPPING_FROM_CENTS = 6000'),
    });
    expect(days, text).toEqual(['buyer-busy', 'buyer-normal', 'price-change-at-checkout']);
    expect(text).toContain('FREE_SHIPPING_FROM_CENTS');
  });

  it('2. the stock check in Store.canAdd: both buyer Days (adding to the cart)', async () => {
    const { days, sel, text } = await selectFor({
      'src/store.ts': (t) => t.replace('return qty < available;', 'return qty <= available;'),
    });
    expect(days, text).toEqual(['buyer-busy', 'buyer-normal', 'price-change-at-checkout']);
    expect(sel.days[0]?.reasons.join(' ')).toContain('POST /cart/add');
  });

  it('3. a renamed test id on the admin page: the admin Scripts that click it', async () => {
    const { days, sel, text } = await selectFor({
      'src/views.ts': (t) => t.replace('data-testid="suspend-${', 'data-testid="suspend-btn-${'),
    });
    expect(days, text).toEqual(['admin-busy', 'admin-normal']);
    expect(sel.scripts.map((s) => s.id).sort()).toEqual(['admin-busy', 'admin-normal']);
    expect(text).toContain('suspend-');
  });

  it('4. price validation in Store.setPrice: the seller Day that changes a price, and the collision Day with every Role', async () => {
    const { days, sel, text } = await selectFor({
      'src/store.ts': (t) =>
        t.replace(
          "'UPDATE listings SET price_cents = ? WHERE id = ?'",
          "'UPDATE listings SET price_cents = ? WHERE id = ? AND status = \\'active\\''",
        ),
    });
    expect(days, text).toEqual(['price-change-at-checkout', 'seller-normal']);
    // Phase 4 exit check 4: only the seller's route changed, yet the buyer's Script of the
    // multi-user Day re-runs too, and says why.
    const scripts = sel.scripts.map((x) => x.id).sort();
    expect(scripts).toEqual([
      'price-change-at-checkout-buyer',
      'price-change-at-checkout-seller',
      'seller-normal',
    ]);
    const buyer = sel.scripts.find((x) => x.id === 'price-change-at-checkout-buyer')!;
    expect(buyer.reasons.join('\n')).toContain('POST /seller/listings/:id/price');
    expect(buyer.reasons.join('\n')).toContain(
      'multi-user Day: all 2 Roles (buyer, seller) re-run together',
    );
    expect(text).toContain('multi-user Day');
  });

  it('4b. a change on the buyer side alone re-runs the seller of the collision Day', async () => {
    const { sel, text } = await selectFor({
      'src/app.ts': (t) =>
        t.replace(
          "const quote = Number.parseInt(String(body.quote ?? ''), 10);",
          "const quote = Number.parseInt(String(body.quote ?? '0'), 10);",
        ),
    });
    const scripts = sel.scripts.map((x) => x.id);
    expect(scripts, text).toContain('price-change-at-checkout-seller');
    expect(scripts).not.toContain('seller-normal');
  });

  it('5. docs and a test no Day links to: nothing runs; a dependency bump runs everything', async () => {
    const docs = await selectFor({
      'README.md': (t) => `${t}\nMore words.\n`,
      'test/pricing.test.ts': (t) => `${t}\n// a note\n`,
    });
    expect(docs.days).toEqual([]);
    expect(docs.text).toContain('Nothing affected');
    expect(docs.sel.ignored.map((i) => i.path).sort()).toEqual([
      'README.md',
      'test/pricing.test.ts',
    ]);
    const deps = await selectFor({
      'package.json': (t) => t.replace('"type": "module"', '"type": "module",\n  "x": 1'),
    });
    expect(deps.sel.all).toBe(true);
    expect(deps.days).toEqual(ALL);
  });

  it('a changed Day file selects that Day and its Script', async () => {
    const { days, sel } = await selectFor({
      [`${PRODUCT.specDir}/days/seller-busy.yaml`]: (t) =>
        t.replace('stock to 12;', 'stock to 12 again;'),
    });
    expect(days).toEqual(['seller-busy']);
    expect(sel.scripts.map((s) => s.id)).toEqual(['seller-busy']);
  });

  it('changed code nothing can be traced to: includes everything rather than guess', async () => {
    const { sel } = await selectFor({
      'src/orphan.ts': () => 'export const x = 1;\n',
    });
    expect(sel.all).toBe(true);
    expect(sel.unsure[0]?.path).toBe('src/orphan.ts');
  });
});

describe('diff parsing', () => {
  it('reads added lines and pure deletions on the new side', () => {
    const files = parseUnifiedDiff(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1..2 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -3 +3 @@',
        '-old',
        '+new',
        '@@ -10,2 +9,0 @@',
        '-gone',
        '-gone2',
      ].join('\n'),
    );
    expect(files).toEqual([
      {
        path: 'a.ts',
        status: 'modified',
        lines: [3, 9],
        added: ['new'],
        removed: ['old', 'gone', 'gone2'],
      },
    ]);
  });
});

describe('Days without routes', () => {
  it('are included when a change reaches any route (demo-pharmacy lists no routes)', async () => {
    const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-select-`));
    await cp(PHARMACY, repo, {
      recursive: true,
      filter: (src) =>
        !/node_modules|[\\/]dist$|\.turbo|[\\/]eval$/.test(src) &&
        basename(src) !== PRODUCT.stateDir,
    });
    git(repo, 'init', '-q');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    const pricing = join(repo, 'src', 'pricing.ts');
    await writeFile(
      pricing,
      (await readFile(pricing, 'utf8')).replace('BULK_THRESHOLD = 10', 'BULK_THRESHOLD = 12'),
    );
    const project = await loadProject(join(repo, PRODUCT.specDir));
    const sel = await selectAffected({
      repoRoot: repo,
      project,
      changes: await changedFiles({ repoRoot: repo }),
    });
    expect(sel.unsure).toEqual([]);
    expect(sel.days.map((d) => d.id).sort()).toEqual(['busy-evening', 'normal-morning']);
    expect(sel.days[1]?.reasons.join(' ')).toContain('BULK_THRESHOLD');
  });
});
