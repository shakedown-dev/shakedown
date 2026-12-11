import { describe, expect, it } from 'vitest';
import { compileDay } from '../src/index.js';

describe('compiler (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(compileDay({} as never, {} as never)).rejects.toThrow(/not implemented/);
  });
});
