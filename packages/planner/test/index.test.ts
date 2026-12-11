import { describe, expect, it } from 'vitest';
import { planDays } from '../src/index.js';

describe('planner (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(planDays({} as never, {} as never)).rejects.toThrow(/not implemented/);
  });
});
