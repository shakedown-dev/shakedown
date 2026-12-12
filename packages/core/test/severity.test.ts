import { describe, expect, it } from 'vitest';
import { ruleSeverity, SEVERITIES } from '../src/index.js';

describe('rule-based severity (D55)', () => {
  it('follows the fixed rubric', () => {
    expect(ruleSeverity({ kind: 'invariant' })).toBe('data-corruption');
    expect(ruleSeverity({ kind: 'invariant', probeError: true })).toBe('blocked-workflow');
    expect(ruleSeverity({ kind: 'guardrail' })).toBe('blocked-workflow');
    expect(ruleSeverity({ kind: 'challenge' })).toBe('blocked-workflow');
    expect(ruleSeverity({ kind: 'error', failedCheck: 'click' })).toBe('blocked-workflow');
    expect(ruleSeverity({ kind: 'drift', failedCheck: 'click' })).toBe('blocked-workflow');
    for (const c of ['text', 'value', 'count'])
      expect(ruleSeverity({ kind: 'assertion', failedCheck: `expect ${c}` })).toBe('wrong-value');
    expect(
      ruleSeverity({ kind: 'assertion', failedCheck: 'expect visible', shownWhenHidden: true }),
    ).toBe('cosmetic');
    expect(ruleSeverity({ kind: 'assertion', failedCheck: 'expect url', lastStep: true })).toBe(
      'friction',
    );
    expect(ruleSeverity({ kind: 'assertion', failedCheck: 'expect visible' })).toBe(
      'blocked-workflow',
    );
  });

  it('a value check is wrong-value even on the last step', () => {
    expect(ruleSeverity({ kind: 'assertion', failedCheck: 'expect text', lastStep: true })).toBe(
      'wrong-value',
    );
  });

  it('only returns rubric levels', () => {
    expect(SEVERITIES).toContain(ruleSeverity({ kind: 'assertion' }));
  });
});
