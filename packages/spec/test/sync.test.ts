import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSpecProject, PRODUCT, parseSpec } from '../src/index.js';

const script = (steps: string, extra = '') => `kind: Script
version: 1
id: s1
role: cashier
${extra}steps:
${steps}`;

describe('sync points and drivers in Scripts', () => {
  it('accepts signal steps and signal waits', () => {
    const r = parseSpec(
      script(
        '  - { id: a, action: signal, name: receipt-open }\n  - { id: b, action: waitFor, signal: sale-done }\n',
      ),
      's.yaml',
    );
    expect(r.issues).toEqual([]);
  });

  it('a waitFor needs exactly one of target or signal', () => {
    const both = parseSpec(
      script('  - { id: a, action: waitFor, signal: x, target: { testid: t } }\n'),
      's.yaml',
    );
    const neither = parseSpec(script('  - { id: a, action: waitFor }\n'), 's.yaml');
    expect(both.ok).toBe(false);
    expect(neither.ok).toBe(false);
    expect(neither.issues[0]?.message).toContain('exactly one of target or signal');
  });

  it('a signal wait has no element state', () => {
    const r = parseSpec(
      script('  - { id: a, action: waitFor, signal: x, state: hidden }\n'),
      's.yaml',
    );
    expect(r.ok).toBe(false);
  });

  it('defaults the driver to web and rejects unknown drivers', () => {
    const ok = parseSpec(script('  - { id: a, action: goto, url: / }\n'), 's.yaml');
    if (!ok.ok || ok.document.kind !== 'Script') throw new Error('expected Script');
    expect(ok.document.value.driver).toBe('web');
    const android = parseSpec(
      script('  - { id: a, action: goto, url: / }\n', 'driver: android\n'),
      's.yaml',
    );
    expect(android.ok).toBe(true);
    const bad = parseSpec(
      script('  - { id: a, action: goto, url: / }\n', 'driver: fax\n'),
      's.yaml',
    );
    expect(bad.ok).toBe(false);
  });
});

describe('Day timeline', () => {
  const day = (timeline: string) => `kind: Day
version: 1
id: d
title: Collision
variant: busy
roles: [cashier, stock_manager]
steps:
  - { id: open-receipt, role: stock_manager, description: Opens a receipt }
  - { id: sell, role: cashier, description: Sells while the receipt is open }
timeline:
${timeline}`;

  async function load(timeline: string) {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-spec-`));
    await writeFile(join(dir, 'day.yaml'), day(timeline));
    for (const r of ['cashier', 'stock_manager'])
      await writeFile(join(dir, `${r}.yaml`), `kind: Role\nversion: 1\nid: ${r}\nname: ${r}\n`);
    return loadSpecProject(dir);
  }

  it('accepts a valid sync point', async () => {
    const p = await load(
      '  - name: receipt-open\n    by: stock_manager\n    after: open-receipt\n    unblocks: [{ role: cashier, before: sell }]\n',
    );
    expect(p.issues).toEqual([]);
  });

  it('checks that steps belong to the named Roles', async () => {
    const p = await load(
      '  - name: receipt-open\n    by: cashier\n    after: open-receipt\n    unblocks: [{ role: stock_manager, before: sell }]\n',
    );
    const messages = p.issues.map((i) => `${i.field}: ${i.message}`);
    expect(messages).toContain('timeline[0].after: "open-receipt" is not a step of Role "cashier"');
    expect(messages).toContain(
      'timeline[0].unblocks[0].before: "sell" is not a step of Role "stock_manager"',
    );
  });
});

describe('Invariant probes', () => {
  it('core no longer accepts SQL probes (they move to optional add-ons)', () => {
    const r = parseSpec(
      'kind: Invariant\nversion: 1\nid: i\ndescription: d\nprobe: { type: sql, query: "select 1" }\nassert: { every: { field: a, op: eq, value: 1 } }\n',
      'i.yaml',
    );
    expect(r.ok).toBe(false);
  });
});
