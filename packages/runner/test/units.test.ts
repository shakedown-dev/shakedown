import type { Day, Script } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  compareSignatures,
  interpolate,
  reviewGate,
  secretVariants,
  selectedByDefault,
  wantsScreenshot,
  wantsStepEvidence,
  wantsTrace,
} from '../src/index.js';

describe('interpolate', () => {
  it('fills ${data.*} and reports unknown paths', () => {
    const missing: string[] = [];
    expect(interpolate('${data.u.name}/${data.nope}', { u: { name: 'mona' } }, missing)).toBe(
      'mona/${data.nope}',
    );
    expect(missing).toEqual(['data.nope']);
  });
});

describe('evidence policy', () => {
  it('screenshots follow all / issues / none', () => {
    expect([wantsScreenshot('all', false), wantsScreenshot('all', true)]).toEqual([true, true]);
    expect([wantsScreenshot('issues', false), wantsScreenshot('issues', true)]).toEqual([
      false,
      true,
    ]);
    expect([wantsScreenshot('none', false), wantsScreenshot('none', true)]).toEqual([false, false]);
  });

  it('step evidence and traces follow full / failures / none', () => {
    expect(wantsStepEvidence('failures', false)).toBe(false);
    expect(wantsStepEvidence('failures', true)).toBe(true);
    expect(wantsTrace('full', false)).toBe(true);
    expect(wantsTrace('none', true)).toBe(false);
  });
});

describe('reviewGate', () => {
  const script = (status: Script['status'], day?: string) =>
    ({ id: 's', status, ...(day ? { day } : {}) }) as Script;
  const days = new Map([['d', { id: 'd', status: 'draft' } as Day]]);

  const rejectedDay = new Map([['r', { id: 'r', status: 'rejected' } as Day]]);

  it('allows approved Scripts with no Day in every mode', () => {
    for (const mode of ['draft', 'ci', 'signoff'] as const)
      expect(reviewGate([script('approved')], new Map(), mode, false).refusals).toEqual([]);
  });

  it('ci refuses drafts, rejected Scripts and unapproved Days', () => {
    expect(reviewGate([script('draft')], new Map(), 'ci', false).refusals).toHaveLength(1);
    expect(reviewGate([script('rejected')], new Map(), 'ci', false).refusals).toHaveLength(1);
    expect(reviewGate([script('approved', 'd')], days, 'ci', false).refusals[0]).toContain(
      'Day "d" is draft',
    );
  });

  it('ci with --allow-unapproved lets them run and lists them', () => {
    const g = reviewGate([script('draft')], new Map(), 'ci', true);
    expect(g.refusals).toEqual([]);
    expect(g.unapproved).toEqual(['s']);
  });

  it('draft runs drafts and lists them, but never anything rejected', () => {
    const g = reviewGate([script('draft'), script('approved', 'd')], days, 'draft', false);
    expect(g.refusals).toEqual([]);
    expect(g.unapproved).toEqual(['s', 's']);
    expect(reviewGate([script('rejected')], new Map(), 'draft', false).refusals).toHaveLength(1);
    expect(reviewGate([script('approved', 'r')], rejectedDay, 'draft', true).refusals).toHaveLength(
      1,
    );
  });

  it('signoff refuses drafts and the override flag itself', () => {
    expect(reviewGate([script('draft')], new Map(), 'signoff', false).refusals).toHaveLength(1);
    expect(reviewGate([script('approved')], new Map(), 'signoff', true).refusals[0]).toContain(
      'not allowed in signoff mode',
    );
  });

  it('default selection follows the mode', () => {
    expect(selectedByDefault(script('draft'), new Map(), 'draft', false)).toBe(true);
    expect(selectedByDefault(script('rejected'), new Map(), 'draft', false)).toBe(false);
    expect(selectedByDefault(script('draft'), new Map(), 'ci', false)).toBe(false);
    expect(selectedByDefault(script('draft'), new Map(), 'ci', true)).toBe(true);
    expect(selectedByDefault(script('draft'), new Map(), 'signoff', true)).toBe(false);
  });
});

describe('verify comparison', () => {
  it('detects any changed, missing or extra step result', () => {
    const a = ['x | 1 | passed | ', 'x | 2 | failed | expect text'];
    expect(compareSignatures(a, [...a], 2)).toEqual([]);
    expect(compareSignatures(a, ['x | 1 | passed | ', 'x | 2 | passed | '], 2)).toHaveLength(1);
    expect(compareSignatures(a, a.slice(0, 1), 3)[0]).toMatchObject({ run: 3, actual: undefined });
  });
});

describe('secretVariants', () => {
  it('covers raw, URL-encoded, form-encoded and JSON-escaped forms', () => {
    const v = secretVariants(['p@ss word"1']);
    expect(v).toContain('p@ss word"1');
    expect(v).toContain('p%40ss%20word%221');
    expect(v).toContain('p%40ss+word%221');
    expect(v).toContain('p@ss word\\"1');
  });
});
