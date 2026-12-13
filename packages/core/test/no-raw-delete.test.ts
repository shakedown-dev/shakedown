// D62: no source file deletes recursively except through removeOwned. A new `rm(…recursive…)`,
// `rmSync(…recursive…)` or `git worktree remove` in source code fails this test.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DIRS = ['apps', 'packages', 'scripts', 'bench', 'integrations', 'examples', 'packaging'];
const SKIP = /(^|[\\/])(node_modules|dist|test|out|\.turbo)([\\/]|$)/;

async function* sources(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (SKIP.test(relative(ROOT, p))) continue;
    if (e.isDirectory()) yield* sources(p);
    else if (/\.(ts|mts|mjs|js)$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p;
  }
}

describe('cleanup goes through removeOwned only (D62)', () => {
  it('has no raw recursive deletes in source code', async () => {
    const found: string[] = [];
    for (const d of DIRS)
      for await (const file of sources(join(ROOT, d))) {
        const text = await readFile(file, 'utf8');
        for (const [n, line] of text.split('\n').entries()) {
          if (
            /\brm(Sync)?\([^)]*recursive/.test(line) ||
            /['"]worktree['"],\s*['"]remove['"]/.test(line)
          )
            found.push(`${relative(ROOT, file).replaceAll('\\', '/')}:${n + 1}: ${line.trim()}`);
        }
      }
    expect(found).toEqual([]);
  });
});
