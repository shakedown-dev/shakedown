import { describe, expect, it } from 'vitest';
import { startRecording } from '../src/index.js';

describe('recorder (stub)', () => {
  it('is not implemented yet', async () => {
    await expect(startRecording({ role: 'cashier', baseUrl: 'http://localhost' })).rejects.toThrow(
      /not implemented/,
    );
  });
});
