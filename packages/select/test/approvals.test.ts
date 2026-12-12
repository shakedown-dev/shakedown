/**
 * Approval changes in a PR (D47): every review change in the spec folder since the base ref,
 * on a real git repo, so CI can list them in their own section.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { approvalChanges, compareReview } from '../src/index.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  });

const day = (extra: string) => `kind: Day
version: 1
id: busy
title: Busy
roles: [cashier]
steps:
  - id: sell
    role: cashier
    description: sell
    expectations:
      - id: total
        says: total is right
        value: "225.00"${extra}
`;

describe('approval changes', () => {
  it('classifies approvals, rejections, drafts and confirmations', () => {
    const approved = {
      kind: 'Script',
      id: 's',
      status: 'approved',
      approvedBy: 'Ada',
      approvedHash: 'a',
    };
    expect(compareReview('s.yaml', { kind: 'Script', id: 's' }, approved)).toEqual([
      { kind: 'Script', id: 's', file: 's.yaml', change: 'approved', by: 'Ada' },
    ]);
    expect(compareReview('s.yaml', approved, { kind: 'Script', id: 's' })[0]?.change).toBe(
      'unapproved',
    );
    // Re-approving changed content counts: the approval now covers something new.
    expect(compareReview('s.yaml', approved, { ...approved, approvedHash: 'b' })[0]?.change).toBe(
      'approved',
    );
    expect(compareReview('s.yaml', approved, approved)).toEqual([]);
    expect(compareReview('x.yaml', undefined, { kind: 'Project', id: 'p' })).toEqual([]);
  });

  it('lists what a branch approved and confirmed against its base, with who', async () => {
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-approvals-`));
    const spec = join(repo, 'app', PRODUCT.specDir);
    await mkdir(join(spec, 'days'), { recursive: true });
    await mkdir(join(spec, 'scripts'), { recursive: true });
    await writeFile(join(spec, 'days', 'busy.yaml'), day(''));
    await writeFile(
      join(spec, 'scripts', 'sale.yaml'),
      'kind: Script\nversion: 1\nid: sale\nrole: cashier\nsteps: []\n',
    );
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'checkout', '-q', '-b', 'feature');
    await writeFile(
      join(spec, 'days', 'busy.yaml'),
      day('\n        confirmedBy: Ada <ada@x>\n        confirmedAt: "2026-12-12T00:00:00Z"'),
    );
    await writeFile(
      join(spec, 'scripts', 'sale.yaml'),
      'kind: Script\nversion: 1\nid: sale\nrole: cashier\nsteps: []\nstatus: approved\napprovedBy: Ada <ada@x>\napprovedAt: "2026-12-12T00:00:00Z"\napprovedHash: abc\n',
    );
    // A new, untracked approved file counts too.
    await writeFile(
      join(spec, 'scripts', 'new.yaml'),
      'kind: Script\nversion: 1\nid: new\nrole: cashier\nsteps: []\nstatus: approved\napprovedBy: Bot <b@x>\napprovedHash: x\n',
    );
    const a = await approvalChanges({ specDir: spec, base: 'main' });
    expect(a.base).toBe('main');
    expect(a.changes).toEqual([
      {
        kind: 'Day',
        id: 'busy',
        file: `app/${PRODUCT.specDir}/days/busy.yaml`,
        change: 'confirmed',
        by: 'Ada <ada@x>',
        items: ['total'],
      },
      {
        kind: 'Script',
        id: 'new',
        file: `app/${PRODUCT.specDir}/scripts/new.yaml`,
        change: 'approved',
        by: 'Bot <b@x>',
      },
      {
        kind: 'Script',
        id: 'sale',
        file: `app/${PRODUCT.specDir}/scripts/sale.yaml`,
        change: 'approved',
        by: 'Ada <ada@x>',
      },
    ]);
  });
});
