import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createToolContext } from '@shakedown-dev/core';
import { Brief, PRODUCT, ProductMap } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  DISCOVER_BRIEF,
  listRolePacksTool,
  readFileTool,
  scanRepo,
  scanRepoTool,
  submitProductMapTool,
  summarizeScan,
} from '../src/index.js';

const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

// The answer key: examples/demo-pharmacy/PLANTED_BUGS.md, "Existing tests".
const EXPECTED_TESTS = [
  ['unit', 'test/pricing.test.ts#lineTotal is price times quantity below 10 units'],
  ['unit', 'test/pricing.test.ts#lineTotal applies 10% bulk discount from 10 units'],
  ['unit', 'test/pricing.test.ts#bulkDiscount is zero below the threshold'],
  ['unit', 'test/pricing.test.ts#formatMoney renders cents with two decimals'],
  ['unit', 'test/i18n.test.ts#Arabic is right-to-left and English is left-to-right'],
  ['unit', 'test/i18n.test.ts#unknown languages fall back to English'],
  ['integration', 'test/app.test.ts#login with valid credentials redirects to the role home'],
  ['integration', 'test/app.test.ts#login with a wrong password is rejected'],
  ['integration', 'test/app.test.ts#cashier sells one unit and stock goes down'],
  ['integration', 'test/app.test.ts#cashier cannot sell a prescription item'],
  ['integration', 'test/app.test.ts#stock view lists every product'],
  ['integration', 'test/app.test.ts#pages require login'],
];

describe('scanRepo on demo-pharmacy', async () => {
  const scan = await scanRepo(PHARMACY);

  it('finds every existing test with the right kind (answer key)', () => {
    expect(scan.tests.map((t) => [t.kind, t.ref]).sort()).toEqual([...EXPECTED_TESTS].sort());
  });

  it('finds routes with the roles their handlers check', () => {
    const route = (m: string, p: string) => scan.routes.find((r) => r.method === m && r.path === p);
    expect(route('POST', '/sell')?.roles).toEqual(['cashier', 'pharmacist']);
    expect(route('POST', '/receipts/:id/confirm')?.roles).toEqual(['stock_manager']);
    expect(route('GET', '/stock')?.roles).toEqual(['cashier', 'pharmacist', 'stock_manager']);
    expect(route('POST', '/login')?.roles).toEqual([]);
    expect(scan.routes.every((r) => /^src\/app\.ts:\d+$/.test(r.source))).toBe(true);
  });

  it('finds roles and the data model, with sources', () => {
    expect(scan.roles.map((r) => r.id)).toEqual(['cashier', 'pharmacist', 'stock_manager']);
    expect(scan.entities.map((e) => e.entity)).toEqual(['users', 'products', 'sales', 'receipts']);
    expect(scan.entities[1]?.fields).toContain('on_hand');
    expect(scan.stack).toEqual(expect.arrayContaining(['hono', 'vitest']));
    expect(scan.testIds.count).toBeGreaterThan(20);
  });

  it('summarises compactly', () => {
    const text = summarizeScan(scan);
    expect(text.length / 4).toBeLessThan(1200);
    expect(text).toContain('POST /sell  src/app.ts:');
  });
});

describe('discovery tools', () => {
  it('scan, read and submit a Product Map that keeps static and ai entries apart', async () => {
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-disc-`));
    await cp(PHARMACY, repo, {
      recursive: true,
      filter: (src) => !/node_modules|[\\/]dist/.test(src) && basename(src) !== PRODUCT.specDir,
    });
    const ctx = createToolContext({ repoRoot: repo });
    expect((await submitProductMapTool.run({ yaml: 'x: 1' }, ctx)).isError).toBe(true);
    const scanned = await scanRepoTool.run({}, ctx);
    expect(scanned.text).toContain('roles found in permission checks (3)');

    const packs = await listRolePacksTool.run({}, ctx);
    expect(packs.text.split('\n')[1]).toMatch(/^0\.\d\d {2}erp-backoffice/);

    const read = await readFileTool.run({ path: 'src/pricing.ts', from: 1, to: 5 }, ctx);
    expect(read.text).toMatch(/^1\| /);
    expect((await readFileTool.run({ path: '../x', from: 1 }, ctx)).isError).toBe(true);

    const bad = await submitProductMapTool.run(
      { yaml: 'app: { description: x }\nfeatures: [{ id: Sell, name: s }]' },
      ctx,
    );
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('features.0.id');

    const good = await submitProductMapTool.run(
      {
        yaml: `app: { description: A small pharmacy till with stock receiving. }
features:
  - { id: sell, name: Sell items, routes: [/sell], roles: [cashier, pharmacist] }
  - { id: receive, name: Receive deliveries, routes: [/receive], roles: [stock_manager] }
roles:
  - { id: cashier, name: Cashier }
  - { id: auditor, name: Auditor }
rolePacks: [{ id: erp-backoffice, confidence: 0.8 }]
`,
      },
      ctx,
    );
    expect(good.isError).toBeUndefined();
    const saved = ProductMap.parse(
      parse(await readFile(join(repo, PRODUCT.specDir, 'product-map.yaml'), 'utf8')),
    );
    expect(saved.roles.find((r) => r.id === 'cashier')).toMatchObject({
      name: 'Cashier',
      provenance: 'static',
    });
    expect(saved.roles.find((r) => r.id === 'auditor')?.provenance).toBe('ai');
    expect(saved.features.every((f) => f.provenance === 'ai')).toBe(true);
    expect(saved.tests).toHaveLength(12);
    expect(saved.tests.every((t) => t.provenance === 'static')).toBe(true);
    await ctx.close();
  });
});

describe('discover brief', () => {
  it('is a valid, domain-neutral brief', () => {
    expect(Brief.safeParse(DISCOVER_BRIEF).success).toBe(true);
    const text = JSON.stringify(DISCOVER_BRIEF).toLowerCase();
    for (const word of ['pharmacy', 'cashier', 'erp', 'stock'])
      expect(text).not.toMatch(new RegExp(`\\b${word}\\b`));
  });
});
