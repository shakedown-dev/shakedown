import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REQUESTS_PER_SECOND,
  effectiveRunConfig,
  PRODUCT,
  parseSpec,
  resolveRunMode,
} from '../src/index.js';

describe('Project config', () => {
  it('applies safe defaults', () => {
    const r = parseSpec(
      'kind: Project\nversion: 1\nname: app\nbaseUrl: http://localhost:3000\n',
      'p.yaml',
    );
    if (!r.ok || r.document.kind !== 'Project') throw new Error(JSON.stringify(r.issues));
    const p = r.document.value;
    expect(p.run.screenshots).toBe('issues');
    expect(p.run.evidence).toBe('failures');
    expect(p.rateLimit).toBeUndefined();
    expect(DEFAULT_REQUESTS_PER_SECOND).toBe(10);
    expect(p.targets.allowedHosts).toEqual([]);
    expect(p.reset).toEqual({ type: 'none' });
  });

  it('rejects an unknown screenshot policy', () => {
    const r = parseSpec(
      'kind: Project\nversion: 1\nname: app\nbaseUrl: http://localhost\nrun: { screenshots: some }\n',
      'p.yaml',
    );
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ field: 'run.screenshots', line: 5 });
  });

  it('sign-off forces full evidence; other modes keep the policy', () => {
    const base = {
      screenshots: 'none',
      evidence: 'none',
      headless: true,
      actionTimeoutMs: 1000,
      crowdMax: 100,
    } as const;
    const run = effectiveRunConfig(base, 'signoff');
    expect(run.screenshots).toBe('all');
    expect(run.evidence).toBe('full');
    expect(effectiveRunConfig(base, 'ci').screenshots).toBe('none');
    expect(effectiveRunConfig(base, 'draft').evidence).toBe('none');
  });

  it('resolves the run mode: flag, then CI, then draft', () => {
    expect(resolveRunMode(undefined, {})).toBe('draft');
    expect(resolveRunMode(undefined, { CI: 'true' })).toBe('ci');
    expect(resolveRunMode(undefined, { CI: '1' })).toBe('ci');
    expect(resolveRunMode(undefined, { CI: 'false' })).toBe('draft');
    expect(resolveRunMode('signoff', { CI: 'true' })).toBe('signoff');
    expect(resolveRunMode('draft', { CI: 'true' })).toBe('draft');
  });

  it(`mode is not a ${PRODUCT.configFile} setting`, () => {
    const r = parseSpec(
      'kind: Project\nversion: 1\nname: app\nbaseUrl: http://localhost\nrun: { mode: draft }\n',
      'p.yaml',
    );
    expect(r.ok).toBe(false);
  });
});
