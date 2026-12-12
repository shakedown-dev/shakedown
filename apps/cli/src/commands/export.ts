import { relative, resolve } from 'node:path';
import { writePlaywrightExport } from '@shakedown-dev/export';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

export interface ExportOptions {
  playwright: boolean;
  out: string;
}

/** `shakedown export --playwright`: plain Playwright specs from single-role Scripts. */
export async function exportCommand(
  dir: string,
  scripts: string[],
  options: ExportOptions,
  io: Io,
): Promise<number> {
  if (!options.playwright) {
    io.err('Choose a format: --playwright (the only one so far).');
    return 2;
  }
  const regenerate = [
    `${PRODUCT.bin} export --playwright`,
    dir,
    ...scripts,
    ...(options.out !== DEFAULT_EXPORT_DIR ? ['--out', options.out] : []),
  ].join(' ');
  try {
    const result = await writePlaywrightExport({
      projectDir: resolve(io.cwd, dir),
      outDir: resolve(io.cwd, options.out),
      regenerate,
      ...(scripts.length ? { scripts } : {}),
    });
    const where = relative(io.cwd, result.outDir) || '.';
    for (const f of result.files) io.out(`  wrote ${where}/${f.path}`);
    for (const s of result.skipped) io.out(`  skipped ${s.script}: ${s.reason}`);
    if (!result.files.length) {
      io.err('Nothing to export.');
      return 1;
    }
    io.out('');
    io.out(`✓ Exported ${result.files.filter((f) => f.path.endsWith('.spec.ts')).length} spec(s).`);
    io.out(`  Run them with: npx playwright test -c ${where}`);
    return 0;
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

export const DEFAULT_EXPORT_DIR = PRODUCT.exportDir;
