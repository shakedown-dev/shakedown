import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProgram, type Io } from '../src/index.js';

const DEMO = fileURLToPath(
  new URL(`../../../examples/demo-pharmacy/${PRODUCT.specDir}`, import.meta.url),
);

let repo: string;
let spec: string;
const KEYS = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

/** A repo with its own git identity; global and system git config are ignored. */
async function makeRepo(user?: { name: string; email: string }) {
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-review-`));
  const empty = join(repo, '.empty-gitconfig');
  await writeFile(empty, '');
  process.env.GIT_CONFIG_GLOBAL = empty;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  execFileSync('git', ['init', '-q'], { cwd: repo });
  if (user) {
    execFileSync('git', ['config', 'user.name', user.name], { cwd: repo });
    execFileSync('git', ['config', 'user.email', user.email], { cwd: repo });
  }
  spec = join(repo, PRODUCT.specDir);
  await cp(DEMO, spec, { recursive: true });
}

function io() {
  const out: string[] = [];
  const err: string[] = [];
  const sink: Io = { out: (l) => out.push(l), err: (l) => err.push(l), cwd: repo };
  return { sink, out, err };
}

function restoreEnv() {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
}
beforeEach(restoreEnv);
afterEach(restoreEnv);

describe('approve / reject', () => {
  it('approves as the git user, binds the content, and an edit makes it a draft again', async () => {
    await makeRepo({ name: 'Ana Reviewer', email: 'ana@example.test' });
    const { sink, out, err } = io();
    const code = await createProgram(sink).run([
      'approve',
      'stock-manager-receive',
      'busy-evening',
      '--dir',
      spec,
    ]);
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out.join('\n')).toContain(
      'Approved Script stock-manager-receive as Ana Reviewer <ana@example.test>',
    );
    const file = join(spec, 'scripts', 'stock-manager-receive.yaml');
    const text = await readFile(file, 'utf8');
    expect(text).toMatch(
      /status: approved\napprovedBy: Ana Reviewer <ana@example.test>\napprovedAt: \S+\napprovedHash: [0-9a-f]{16}\n/,
    );
    let project = await loadProject(spec);
    expect(project.issues).toEqual([]);
    expect(project.scripts.get('stock-manager-receive')?.script.status).toBe('approved');
    expect(project.staleApprovals).toEqual([]);

    await writeFile(file, text.replace('seed: 1', 'seed: 2'));
    project = await loadProject(spec);
    expect(project.scripts.get('stock-manager-receive')?.script.status).toBe('draft');
    expect(project.staleApprovals.map((s) => s.id)).toEqual(['stock-manager-receive']);
  });

  it('rejects with a reason', async () => {
    await makeRepo({ name: 'Ana Reviewer', email: 'ana@example.test' });
    const { sink, out } = io();
    const code = await createProgram(sink).run([
      'reject',
      'busy-evening',
      '--dir',
      spec,
      '--reason',
      'wrong opening hours',
    ]);
    expect(code).toBe(0);
    expect(out[0]).toContain('Rejected Day busy-evening');
    const text = await readFile(join(spec, 'days', 'busy-evening.yaml'), 'utf8');
    expect(text).toContain('status: rejected\nrejectedBy: Ana Reviewer <ana@example.test>');
    expect(text).toContain('rejectionReason: wrong opening hours');
  });

  it('refuses without a git user, and on unknown ids, changing nothing', async () => {
    await makeRepo();
    const before = await readFile(join(spec, 'days', 'busy-evening.yaml'), 'utf8');
    const a = io();
    expect(await createProgram(a.sink).run(['approve', 'busy-evening', '--dir', spec])).toBe(2);
    expect(a.err.join('\n')).toContain('No git user');
    const b = io();
    expect(await createProgram(b.sink).run(['approve', 'nope', '--dir', spec])).toBe(2);
    expect(await readFile(join(spec, 'days', 'busy-evening.yaml'), 'utf8')).toBe(before);
  });
});

describe('confirm', () => {
  it('confirms an unconfirmed expectation as the git user, without undoing the Day approval', async () => {
    await makeRepo({ name: 'Ana Reviewer', email: 'ana@example.test' });
    const file = join(spec, 'days', 'normal-morning.yaml');
    await writeFile(
      file,
      (await readFile(file, 'utf8')).replace(
        / {8}source:\s*\{\s*kind: code,\s*ref: "src\/pricing\.ts:11-15",\s*quote: "(?:[^"\\]|\\.)*",?\s*\}\n/,
        '',
      ),
    );
    const a = io();
    expect(await createProgram(a.sink).run(['approve', 'normal-morning', '--dir', spec])).toBe(0);
    expect(a.out.join('\n')).toContain('confirm normal-morning small-sale-total');
    const c = io();
    expect(await createProgram(c.sink).run(['confirm', 'normal-morning', '--dir', spec])).toBe(0);
    expect(c.out[0]).toContain('Confirmed 1 expectation(s) in Day normal-morning');
    const project = await loadProject(spec);
    const day = project.days.get('normal-morning');
    expect(day?.status).toBe('approved');
    expect(project.staleApprovals).toEqual([]);
    const exp = day?.steps.flatMap((s) => s.expectations).find((e) => e.id === 'small-sale-total');
    expect(exp?.confirmedBy).toBe('Ana Reviewer <ana@example.test>');
    const bad = io();
    expect(
      await createProgram(bad.sink).run(['confirm', 'normal-morning', 'nope', '--dir', spec]),
    ).toBe(2);
    expect(bad.err[0]).toContain('No expectation "nope"');
  });
});
