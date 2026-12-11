import { describe, expect, it } from 'vitest';
import { triage } from '../src/index.js';

describe('triage (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(triage([], {} as never)).rejects.toThrow(/not implemented/);
  });
});
