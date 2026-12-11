import { describe, expect, it } from 'vitest';
import { proposePatch } from '../src/index.js';

describe('healer (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(
      proposePatch({} as never, { stepId: 'a', error: 'x' }, {} as never),
    ).rejects.toThrow(/not implemented/);
  });
});
