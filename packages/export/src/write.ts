import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadProject } from '@shakedown-dev/core';
import { formatIssue, PRODUCT } from '@shakedown-dev/spec';
import { exportPlaywright, type PlaywrightExport } from './playwright.js';

export interface ExportCommandOptions {
  /** Folder with the Shakedown files. */
  projectDir: string;
  /** Where to write the specs. */
  outDir: string;
  scripts?: string[];
  regenerate: string;
}

/** Loads the project, builds the export and writes it. Throws on invalid spec files. */
export async function writePlaywrightExport(
  options: ExportCommandOptions,
): Promise<PlaywrightExport & { outDir: string }> {
  const project = await loadProject(resolve(options.projectDir));
  if (project.issues.length) {
    throw new Error(
      `Fix these problems first (see \`${PRODUCT.bin} validate\`):\n${project.issues.map(formatIssue).join('\n')}`,
    );
  }
  const result = exportPlaywright(project, {
    regenerate: options.regenerate,
    ...(options.scripts ? { scripts: options.scripts } : {}),
  });
  const outDir = resolve(options.outDir);
  await mkdir(outDir, { recursive: true });
  for (const file of result.files) await writeFile(join(outDir, file.path), file.content);
  return { ...result, outDir };
}
