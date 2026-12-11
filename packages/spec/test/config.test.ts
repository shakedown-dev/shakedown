import { describe, expect, it } from 'vitest';
import { DEFAULT_REQUESTS_PER_SECOND, effectiveRunConfig, parseSpec } from '../src/index.js';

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
    expect(p.rateLimit.requestsPerSecond).toBe(DEFAULT_REQUESTS_PER_SECOND);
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

  it('sign-off forces full evidence', () => {
    const run = effectiveRunConfig({
      screenshots: 'none',
      evidence: 'none',
      signoff: true,
      headless: true,
      actionTimeoutMs: 1000,
    });
    expect(run.screenshots).toBe('all');
    expect(run.evidence).toBe('full');
  });
});
