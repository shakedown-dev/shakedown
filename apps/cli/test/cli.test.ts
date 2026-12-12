import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { createProgram, type Io } from '../src/index.js';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

function captureIo(cwd = repoRoot) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (l) => out.push(l), err: (l) => err.push(l), cwd };
  return { io, out, err };
}

describe(`${PRODUCT.bin} validate`, () => {
  it('passes on the demo-pharmacy example and reports coverage gaps', async () => {
    const { io, out, err } = captureIo();
    const code = await createProgram(io).run([
      'validate',
      `examples/demo-pharmacy/${PRODUCT.specDir}`,
    ]);
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out[0]).toMatch(
      /is valid \(1 Project, 3 Roles, 2 Days, 3 Scripts, 1 Invariant, 1 Recording\)/,
    );
    expect(out.join('\n')).toContain('receive-delivery');
  });

  it('fails with file, line and field for a broken file', async () => {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-cli-`));
    await writeFile(join(dir, 'role.yaml'), 'kind: Role\nversion: 1\nid: Cashier\nname: x\n');
    const { io, err } = captureIo(dir);
    const code = await createProgram(io).run(['validate', '.']);
    expect(code).toBe(1);
    expect(err[0]).toMatch(/role\.yaml:3:5 {2}id: must be lower-case/);
  });

  it('explains a missing folder', async () => {
    const { io, err } = captureIo();
    expect(await createProgram(io).run(['validate', 'nope-not-here'])).toBe(2);
    expect(err[0]).toContain('folder not found');
  });
});

describe('other commands', () => {
  it('report points to Studio', async () => {
    const { io, out } = captureIo();
    expect(await createProgram(io).run(['report'])).toBe(0);
    expect(out.join('\n')).toContain('studio --open');
  });

  it('init offers a CODEOWNERS entry for the spec folder and writes it once (D47)', async () => {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-init-`));
    const offer = captureIo(dir);
    expect(await createProgram(offer.io).run(['init'])).toBe(0);
    expect(offer.out.join('\n')).toContain(`/${PRODUCT.specDir}/ @your-org/your-team`);
    expect(offer.out.join('\n')).toContain('Require review from Code Owners');
    const w = captureIo(dir);
    expect(await createProgram(w.io).run(['init', '--codeowners', '@acme/qa'])).toBe(0);
    expect(await createProgram(w.io).run(['init', '--codeowners', '@acme/qa'])).toBe(0);
    const text = await readFile(join(dir, '.github', 'CODEOWNERS'), 'utf8');
    expect(text.match(/@acme\/qa/g)).toHaveLength(1);
    expect(text).toContain(`/${PRODUCT.specDir}/ @acme/qa`);
  });

  it('rejects a bad --screenshots value', async () => {
    const { io, err } = captureIo();
    expect(await createProgram(io).run(['run', '--screenshots', 'some'])).not.toBe(0);
    expect(err.join('\n')).toContain('Allowed choices are all, issues, none');
  });

  it('passes run options through to the runner', async () => {
    const { io } = captureIo();
    let seen: unknown;
    const program = createProgram(io, async (dir, scripts, options) => {
      seen = { dir, scripts, options };
      return 0;
    });
    await program.run([
      'run',
      'x',
      's1',
      '--screenshots',
      'all',
      '--allow-unapproved',
      '--verify',
      '10',
      '--mode',
      'ci',
    ]);
    expect(seen).toMatchObject({
      dir: 'x',
      scripts: ['s1'],
      options: { screenshots: 'all', allowUnapproved: true, verify: 10, mode: 'ci' },
    });
  });
});

describe('approval changes in CI output (D47)', () => {
  it('prints them as their own section, grouped by change and name', async () => {
    const { approvalSection } = await import('@shakedown-dev/runner');
    const lines = approvalSection({
      base: 'origin/main',
      changes: [
        { kind: 'Day', id: 'busy', file: 'a/days/busy.yaml', change: 'approved', by: 'Ada' },
        { kind: 'Day', id: 'calm', file: 'a/days/calm.yaml', change: 'approved', by: 'Ada' },
        { kind: 'Script', id: 'sale', file: 'a/scripts/sale.yaml', change: 'approved', by: 'Ada' },
        {
          kind: 'Day',
          id: 'busy',
          file: 'a/days/busy.yaml',
          change: 'confirmed',
          by: 'Bo',
          items: ['t1', 't2'],
        },
      ],
    });
    expect(lines[0]).toBe('Approval changes since origin/main (check these in review):');
    expect(lines).toContain('  Approved in this PR: 2 Days, 1 Script, by Ada');
    expect(lines).toContain('  Confirmed expected values in this PR: 2 in Days, by Bo');
    expect(lines).toContain('    Day busy (t1, t2)  a/days/busy.yaml');
    expect(approvalSection({ base: 'main', changes: [] })).toEqual([
      'Approval changes since main: none',
    ]);
  });
});

describe(`${PRODUCT.bin} export`, () => {
  it('writes Playwright specs with a regenerate header', async () => {
    const out = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-export-`));
    const { io, out: lines } = captureIo();
    const code = await createProgram(io).run([
      'export',
      `examples/demo-pharmacy/${PRODUCT.specDir}`,
      '--playwright',
      '--out',
      out,
    ]);
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('cashier-bulk-sale.spec.ts');
    expect(lines.join('\n')).toContain('Exported 3 spec(s)');
    const { readFile } = await import('node:fs/promises');
    const spec = await readFile(join(out, 'cashier-small-sale.spec.ts'), 'utf8');
    expect(spec).toContain(
      `// Regenerate with: ${PRODUCT.bin} export --playwright examples/demo-pharmacy/${PRODUCT.specDir} --out ${out}`,
    );
  });

  it('asks for a format', async () => {
    const { io, err } = captureIo();
    expect(
      await createProgram(io).run(['export', `examples/demo-pharmacy/${PRODUCT.specDir}`]),
    ).toBe(2);
    expect(err[0]).toContain('--playwright');
  });
});
