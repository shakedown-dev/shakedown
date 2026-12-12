import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT } from '@shakedown-dev/spec';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkCitation } from '../src/index.js';

let repo: string;
const ctx = () => ({ repoRoot: repo, rolepackRules: new Set(['shop/stock-non-negative']) });

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-cite-`));
  await mkdir(join(repo, 'src'));
  await mkdir(join(repo, 'test'));
  await mkdir(join(repo, 'docs'));
  await writeFile(join(repo, 'src/pricing.ts'), 'a\nb\nc\n');
  await writeFile(
    join(repo, 'test/pricing.test.ts'),
    "it('shipping is free from 50.00', () => {});\n",
  );
  await writeFile(join(repo, 'docs/rules.md'), '# Rules\n\n## Free shipping\n\nFrom 50.00.\n');
  await writeFile(join(repo, '.env'), 'SECRET=1\n');
});

describe('citations point at something real', () => {
  it('accepts code lines and ranges that exist', async () => {
    expect(await checkCitation({ kind: 'code', ref: 'src/pricing.ts:3' }, ctx())).toBeUndefined();
    expect(await checkCitation({ kind: 'code', ref: 'src/pricing.ts:1-3' }, ctx())).toBeUndefined();
  });

  it('refuses missing files, lines past the end, and paths outside the repo', async () => {
    expect(await checkCitation({ kind: 'code', ref: 'src/pricing.ts:4' }, ctx())).toContain(
      'has 3 lines',
    );
    expect(await checkCitation({ kind: 'code', ref: 'src/nope.ts:1' }, ctx())).toContain(
      'does not exist',
    );
    expect(await checkCitation({ kind: 'code', ref: '../outside.ts:1' }, ctx())).toContain(
      'outside the repo',
    );
    expect(await checkCitation({ kind: 'code', ref: '.env:1' }, ctx())).toContain("can't be cited");
  });

  it('checks test names, docs headings and lines, and role-pack rules', async () => {
    const test = (ref: string) => checkCitation({ kind: 'test', ref }, ctx());
    expect(await test('test/pricing.test.ts#shipping is free from 50.00')).toBeUndefined();
    expect(await test('test/pricing.test.ts#an invented test')).toContain('no test named');
    const docs = (ref: string) => checkCitation({ kind: 'docs', ref }, ctx());
    expect(await docs('docs/rules.md#free-shipping')).toBeUndefined();
    expect(await docs('docs/rules.md#Free shipping')).toBeUndefined();
    expect(await docs('docs/rules.md:5')).toBeUndefined();
    expect(await docs('docs/rules.md#returns')).toContain('no heading');
    const pack = (ref: string) => checkCitation({ kind: 'rolepack', ref }, ctx());
    expect(await pack('shop/stock-non-negative')).toBeUndefined();
    expect(await pack('shop/made-up-rule')).toContain('no role-pack rule');
  });
});
