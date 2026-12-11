import { describe, expect, it } from 'vitest';
import { gaps } from '../src/index.js';

describe('testlinks', () => {
  it('reports steps without links as gaps', () => {
    expect(
      gaps([
        { id: 'a', testLinks: [{ kind: 'unit', ref: 't.ts#x', source: 'static', confidence: 1 }] },
        { id: 'b', testLinks: [] },
      ]),
    ).toEqual(['b']);
  });
});
