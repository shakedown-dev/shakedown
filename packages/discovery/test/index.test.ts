import { describe, expect, it } from 'vitest';
import { discover } from '../src/index.js';

describe('discovery (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(
      discover(
        { repoRoot: '.' },
        {
          model: {
            id: 'x',
            complete: async () => ({
              text: '',
              model: '',
              inputTokens: 0,
              outputTokens: 0,
              cached: false,
            }),
          },
        },
      ),
    ).rejects.toThrow(/not implemented/);
  });
});
