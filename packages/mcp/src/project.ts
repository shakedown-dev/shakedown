import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ToolContext } from '@shakedown-dev/core';
import { PRODUCT, type ProjectConfig, parseSpec } from '@shakedown-dev/spec';

export const PROJECT_FILE = PRODUCT.configFile;

/** Reads and validates shakedown.yaml. Throws a message the agent can act on. */
export async function loadConfig(ctx: ToolContext): Promise<ProjectConfig> {
  const file = join(ctx.specDir, PROJECT_FILE);
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined)
    throw new Error(
      `No ${PRODUCT.specDir}/${PRODUCT.configFile} yet. Call next_task: it walks you through init_project.`,
    );
  const parsed = parseSpec(text, `${PRODUCT.specDir}/${PROJECT_FILE}`);
  if (!parsed.ok || parsed.document.kind !== 'Project') {
    throw new Error(
      `${PRODUCT.specDir}/${PROJECT_FILE} is invalid:\n${parsed.issues.map((i) => `  - ${i.field}: ${i.message}`).join('\n')}`,
    );
  }
  return parsed.document.value;
}
