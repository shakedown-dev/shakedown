// Phase 5 exit check 4 (D57): citations survive a Biome reformat of a demo app. Each line
// citation is anchored to the text it cites; after a reformat with very different settings
// (indent, line width, quotes, semicolons, trailing commas) every citation is found again,
// and only text that is really gone breaks one.
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { fixCitations, loadProject, reviewCitations } from '../src/index.js';

const exec = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BIOME = join(ROOT, 'node_modules', '@biomejs', 'biome', 'bin', 'biome');

async function copyDemo(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-reformat-`));
  for (const part of ['src', 'test', PRODUCT.specDir])
    await cp(join(ROOT, 'examples', name, part), join(dir, part), { recursive: true });
  return dir;
}

const ctx = (repoRoot: string) => ({ repoRoot, rolepackRules: new Set<string>() });
// Role-pack and recording citations don't point into files; this test is about the ones that do.
const inFiles = <T extends { citation: { kind: string } }>(list: T[]) =>
  list.filter((e) => e.citation.kind !== 'rolepack' && e.citation.kind !== 'recording');

describe('citations survive a reformat', () => {
  for (const demo of ['demo-marketplace', 'demo-social', 'demo-pharmacy']) {
    it(demo, async () => {
      const repo = await copyDemo(demo);
      const spec = join(repo, PRODUCT.specDir);
      await fixCitations(await loadProject(spec), ctx(repo));
      const anchored = (await reviewCitations(await loadProject(spec), ctx(repo))).filter(
        (e) => e.citation.quote,
      );
      expect(anchored.length).toBeGreaterThan(0);
      expect(anchored.every((e) => e.state === 'ok')).toBe(true);

      const before = await readFile(
        join(repo, anchored[0]?.citation.ref.split(':')[0] ?? ''),
        'utf8',
      );
      await writeFile(
        join(repo, 'biome.json'),
        JSON.stringify({
          formatter: { indentStyle: 'space', indentWidth: 4, lineWidth: 50 },
          javascript: {
            formatter: { quoteStyle: 'double', semicolons: 'asNeeded', trailingCommas: 'none' },
          },
        }),
      );
      await exec(process.execPath, [BIOME, 'format', '--write', 'src', 'test'], { cwd: repo });
      const after = await readFile(
        join(repo, anchored[0]?.citation.ref.split(':')[0] ?? ''),
        'utf8',
      );
      expect(after).not.toBe(before);

      const project = await loadProject(spec);
      const entries = inFiles(await reviewCitations(project, ctx(repo)));
      expect(entries.filter((e) => e.state === 'broken')).toEqual([]);
      expect(entries.some((e) => e.state === 'moved')).toBe(true);
      // The fix moves the hints; then everything is exactly where it says.
      await fixCitations(project, ctx(repo));
      const fixed = inFiles(await reviewCitations(await loadProject(spec), ctx(repo)));
      expect(fixed.every((e) => e.state === 'ok')).toBe(true);
      expect((await loadProject(spec)).staleApprovals).toEqual([]);
    }, 60_000);
  }

  it('breaks only when the cited text is really gone', async () => {
    const repo = await copyDemo('demo-marketplace');
    const spec = join(repo, PRODUCT.specDir);
    await fixCitations(await loadProject(spec), ctx(repo));
    const [first] = (await reviewCitations(await loadProject(spec), ctx(repo))).filter(
      (e) => e.citation.quote && e.citation.kind === 'code',
    );
    const file = join(repo, first?.citation.ref.split(':')[0] ?? '');
    const text = await readFile(file, 'utf8');
    const line = Number(first?.citation.ref.split(':')[1]?.split('-')[0]);
    const lines = text.split('\n');
    lines[line - 1] = '// this line was rewritten';
    await writeFile(file, lines.join('\n'));
    const entries = await reviewCitations(await loadProject(spec), ctx(repo));
    expect(entries.find((e) => e.owner === first?.owner)?.state).toBe('broken');
  });
});
