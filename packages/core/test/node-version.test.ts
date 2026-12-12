import { describe, expect, it } from 'vitest';
import { nodeVersionWarning } from '../src/node-version.js';

describe('nodeVersionWarning', () => {
  it('is silent on LTS (even) releases', () => {
    expect(nodeVersionWarning('24.24.0')).toBeUndefined();
    expect(nodeVersionWarning('22.13.0')).toBeUndefined();
  });

  it('warns on odd releases', () => {
    expect(nodeVersionWarning('25.2.1')).toMatch(/Node 25\.2\.1 is not an LTS release/);
  });
});
