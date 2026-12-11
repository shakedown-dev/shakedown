import { describe, expect, it } from 'vitest';

describe('studio (placeholder)', () => {
  it('has an entry module', async () => {
    await expect(import('../src/index.js')).resolves.toBeDefined();
  });
});
