import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { coverageGaps, documentsOf, loadSpecProject, PRODUCT } from '../src/index.js';

const example = fileURLToPath(
  new URL(`../../../examples/demo-pharmacy/${PRODUCT.specDir}`, import.meta.url),
);

describe('loadSpecProject', () => {
  it('validates the demo-pharmacy example with no issues', async () => {
    const project = await loadSpecProject(example);
    expect(project.issues).toEqual([]);
    expect(documentsOf(project, 'Role')).toHaveLength(3);
    expect(documentsOf(project, 'Script').length).toBeGreaterThanOrEqual(2);
  });

  it('finds coverage gaps through Day step links', async () => {
    const project = await loadSpecProject(example);
    const day = documentsOf(project, 'Day').find((d) => d.value.id === 'normal-morning')?.value;
    const script = documentsOf(project, 'Script').find(
      (s) => s.value.id === 'stock-manager-receive',
    )?.value;
    expect(script && coverageGaps(script, day).length).toBe(script?.steps.length);
  });

  it('reports broken references between files', async () => {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-spec-`));
    await writeFile(
      join(dir, 'script.yaml'),
      'kind: Script\nversion: 1\nid: s\nrole: ghost\nday: nope\nsteps:\n  - { id: a, action: goto, url: /, dayStep: x }\n',
    );
    const project = await loadSpecProject(dir);
    const messages = project.issues.map((i) => `${i.field}: ${i.message}`);
    expect(messages).toContain('role: unknown Role "ghost"');
    expect(messages).toContain('day: unknown Day "nope"');
  });
});
