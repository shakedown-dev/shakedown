import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoScrubber } from '../src/index.js';

describe('demo mode scrubbing (D60)', () => {
  const repo = join(homedir(), 'code', 'my-app');
  const scrub = demoScrubber({ repoRoot: repo, names: ['Ana Reviewer'] });

  it('makes repo paths relative and home paths start with ~', () => {
    expect(scrub(`output: ${join(repo, '.state', 'runs', 'r1')}`)).toBe(
      `output: ${join('.state', 'runs', 'r1')}`,
    );
    expect(scrub(`file:///${repo.replaceAll('\\', '/').replace(/^\//, '')}/src/a.ts`)).toBe(
      'file://src/a.ts',
    );
    expect(scrub(`cache in ${join(homedir(), '.cache', 'x')}`)).toBe(
      `cache in ${join('~', '.cache', 'x')}`,
    );
    expect(scrub(JSON.stringify({ p: join(repo, 'x.json') }))).not.toContain(
      homedir().replaceAll('\\', '\\\\'),
    );
  });

  it('hides the user and e-mail addresses', () => {
    expect(scrub('approved as Ana Reviewer <ana@corp.io>')).toBe(
      'approved as you <you@example.com>',
    );
    const user = userInfo().username;
    if (user.length > 1) expect(scrub(`hello ${user}`)).toBe('hello you');
    expect(scrub('write to buyer@shop.test')).toBe('write to you@example.com');
  });
});
