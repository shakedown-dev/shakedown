import { describe, expect, it } from 'vitest';
import { PLANNED_TOOLS, startServer } from '../src/index.js';

describe('mcp (stub)', () => {
  it('lists planned tools and is not implemented yet', async () => {
    expect(PLANNED_TOOLS).toContain('shakedown.run');
    await expect(startServer({ projectDir: '.' })).rejects.toThrow(/not implemented/);
  });
});
