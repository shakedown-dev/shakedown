import { RunEventBus } from '@shakedown-dev/core';
import { describe, expect, it } from 'vitest';
import { attachLive } from '../src/index.js';

describe('live (stub)', () => {
  it('only accepts a read-only event source and is not implemented yet', () => {
    expect(() => attachLive(new RunEventBus().source)).toThrow(/not implemented/);
  });
});
