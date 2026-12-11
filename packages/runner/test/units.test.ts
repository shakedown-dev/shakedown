import type { Day, Script } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  compareSignatures,
  interpolate,
  reviewGate,
  secretVariants,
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

  it('allows approved Scripts with no Day', () => {
    expect(reviewGate([script('approved')], new Map(), false).refusals).toEqual([]);
  });

  it('refuses drafts, rejected Scripts and unapproved Days', () => {
    expect(reviewGate([script('draft')], new Map(), false).refusals).toHaveLength(1);
    expect(reviewGate([script('rejected')], new Map(), false).refusals).toHaveLength(1);
    expect(reviewGate([script('approved', 'd')], days, false).refusals[0]).toContain(
      'Day "d" is draft',
    );
  });

  it('--allow-unapproved lets them run and lists them', () => {
    const g = reviewGate([script('draft')], new Map(), true);
    expect(g.refusals).toEqual([]);
    expect(g.unapproved).toEqual(['s']);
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
