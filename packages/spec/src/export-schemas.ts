/**
 * Writes JSON Schema files for every spec kind into ./schema, for editors and other tools.
 * Run by `pnpm build`.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DOCUMENT_KINDS, SCHEMAS } from './document.js';
import { PRODUCT } from './product.js';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema');

export async function exportSchemas(dir = outDir): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const written: string[] = [];
  for (const kind of DOCUMENT_KINDS) {
    const schema = z.toJSONSchema(SCHEMAS[kind], { io: 'input', unrepresentable: 'any' });
    const file = join(
      dir,
      `${kind.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase())}.schema.json`,
    );
    await writeFile(
      file,
      `${JSON.stringify({ $id: `${PRODUCT.projectUrl}/schema/${kind}`, title: kind, ...schema }, null, 2)}\n`,
    );
    written.push(file);
  }
  return written;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = await exportSchemas();
  console.log(`wrote ${files.length} JSON Schema files to ${outDir}`);
}
