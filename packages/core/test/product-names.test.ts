/**
 * Every product name comes from one place (packages/spec/src/product.ts, D38). This test fails
 * on a name hard-coded anywhere else in code, so `pnpm rename-product` stays one command.
 */
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { currentNames, findStrayNames, stripComments } from '../../../scripts/product-names.mjs';
import { replacements, validateNames } from '../../../scripts/rename-product.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

describe('product names', () => {
  it('has no stray product names in code', () => {
    expect(findStrayNames(ROOT)).toEqual([]);
  });

  it('reads the same names the code uses', () => {
    const names = currentNames(ROOT);
    expect(names.name).toBe(PRODUCT.name);
    expect(names.slug).toBe(PRODUCT.slug);
    expect(names.scope).toBe(PRODUCT.scope);
    expect(names.org).toBe(PRODUCT.org);
  });

  it('derives every user-visible name from the four literals', () => {
    const { slug, name } = PRODUCT;
    expect(PRODUCT.configFile).toBe(`${slug}.yaml`);
    expect(PRODUCT.stateDir).toBe(`.${slug}`);
    expect(PRODUCT.wellKnownPath).toBe(`/.well-known/${slug}.txt`);
    expect(PRODUCT.studioTitle).toBe(`${name} Studio`);
    expect(PRODUCT.envPrefix).toBe(`${slug.toUpperCase().replace(/-/g, '_')}_`);
  });

  it('strips comments but keeps strings, templates and regexes', () => {
    const src = [
      "const a = 'x // not a comment'; // gone",
      '/* gone */ const b = `t ${a /* gone */} // kept`;',
      "const r = /a\\/\\/b'/; const c = '\\'';",
    ].join('\n');
    const out = stripComments(src);
    expect(out).toContain("'x // not a comment'");
    expect(out).toContain('// kept`');
    expect(out).toContain("/a\\/\\/b'/");
    expect(out).not.toContain('gone');
    expect(out.split('\n')).toHaveLength(3);
  });

  it('builds ordered replacements: scope, org, env, name, slug', () => {
    const from = { name: 'Old Thing', slug: 'oldthing', scope: '@old-dev', org: 'old-dev' };
    const to = { name: 'New Thing', slug: 'new-thing', scope: '@newco', org: 'newco' };
    let text =
      "import '@old-dev/core'; OLDTHING_BASE_URL; Old Thing/1.0 (+https://github.com/old-dev/oldthing); oldthing.yaml";
    for (const [re, v] of replacements(from, to)) text = text.replace(re, v);
    expect(text).toBe(
      "import '@newco/core'; NEW_THING_BASE_URL; New Thing/1.0 (+https://github.com/newco/new-thing); new-thing.yaml",
    );
  });

  it('refuses unusable names', () => {
    expect(validateNames({ name: 'X', slug: 'Bad Slug', scope: 'nope', org: 'ok' })).toHaveLength(
      2,
    );
    expect(validateNames({ name: 'Fine', slug: 'fine', scope: '@fine', org: 'fine' })).toEqual([]);
  });
});
