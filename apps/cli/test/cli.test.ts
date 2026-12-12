import { mkdtemp, writeFile } from 'node:fs/promises';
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
    expect(out[0]).toMatch(/is valid \(1 Project, 3 Roles, 2 Days, 3 Scripts, 1 Invariant\)/);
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
  it('init and report are helpful stubs', async () => {
    const { io, out } = captureIo();
    expect(await createProgram(io).run(['init'])).toBe(0);
    expect(await createProgram(io).run(['report'])).toBe(0);
    expect(out.join('\n')).toContain('not implemented yet');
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
