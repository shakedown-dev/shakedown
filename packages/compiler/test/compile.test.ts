import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from '@shakedown-dev/core';
import { Brief, PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { COMPILE_BRIEF, checkScript } from '../src/index.js';

const SPEC = fileURLToPath(
  new URL(`../../../examples/demo-pharmacy/${PRODUCT.specDir}`, import.meta.url),
);

describe('checkScript', () => {
  it('accepts the demo Scripts', async () => {
    const project = await loadProject(SPEC);
    const bulk = project.scripts.get('cashier-bulk-sale')!.script;
    // The demo Script compiles only part of its Day, which the check reports.
    expect(await checkScript(bulk, SPEC)).toEqual([
      'Day steps not compiled: small-sale, receive-delivery',
    ]);
  });

  it('reports unknown Days, missing dayStep and unset data', async () => {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-compile-`));
    await cp(SPEC, dir, { recursive: true });
    const project = await loadProject(dir);
    const base = project.scripts.get('cashier-small-sale')!.script;
    const problems = await checkScript(
      {
        ...base,
        day: 'normal-morning',
        steps: [
          { ...base.steps[0]!, dayStep: undefined } as never,
          {
            id: 'x',
            action: 'fill',
            target: { testid: 'a' },
            value: '${data.users.ghost.password}',
            dayStep: 'cashier-login',
            testLinks: [],
          },
        ],
      },
      dir,
    );
    expect(problems.join('\n')).toContain('every step names the Day step');
    expect(problems.join('\n')).toContain('${data.users.ghost.password} is not set');
  });

  it('the compile brief is valid and domain-neutral', () => {
    expect(Brief.safeParse(COMPILE_BRIEF).success).toBe(true);
    expect(JSON.stringify(COMPILE_BRIEF).toLowerCase()).not.toMatch(/\b(pharmacy|cashier|erp)\b/);
  });
});
