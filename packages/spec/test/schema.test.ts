import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportSchemas } from '../src/export-schemas.js';
import { PRODUCT } from '../src/index.js';

describe('JSON Schema export', () => {
  it('writes one schema per kind', async () => {
    const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-schema-`));
    const files = await exportSchemas(dir);
    expect(files).toHaveLength(7);
    const script = JSON.parse(await readFile(join(dir, 'script.schema.json'), 'utf8'));
    expect(script.title).toBe('Script');
    expect(script.properties.status.enum).toEqual(['draft', 'approved', 'rejected']);
  });
});
