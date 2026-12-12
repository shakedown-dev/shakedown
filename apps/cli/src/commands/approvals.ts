import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ApprovalChangesRecord } from '@shakedown-dev/report';
import { approvalChanges } from '@shakedown-dev/select';
import type { Io } from '../io.js';

const run = promisify(execFile);

async function refExists(cwd: string, ref: string): Promise<boolean> {
  try {
    await run('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd });
    return true;
  } catch {
    return false;
  }
}

/**
 * The base ref for "what changed in this PR" (D47): `--base`, else the pull request's target
 * branch in GitHub Actions (`GITHUB_BASE_REF`), else `origin/main`, `main`, `origin/master`.
 */
export async function approvalBase(
  cwd: string,
  base: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const candidates = base
    ? [base]
    : [
        ...(env.GITHUB_BASE_REF ? [`origin/${env.GITHUB_BASE_REF}`] : []),
        'origin/main',
        'main',
        'origin/master',
      ];
  for (const c of candidates) if (await refExists(cwd, c)) return c;
  return undefined;
}

/**
 * Review changes in the spec folder since the base ref, for the CI section. Never fails a Run:
 * without git or a base ref it says so and returns undefined.
 */
export async function ciApprovalChanges(
  dir: string,
  base: string | undefined,
  io: Io,
): Promise<ApprovalChangesRecord | undefined> {
  const specDir = resolve(io.cwd, dir);
  const ref = await approvalBase(specDir, base);
  if (!ref) {
    io.out(
      `Approval changes: no base ref to compare with (pass --base <ref>); approvals in this change are not listed.`,
    );
    return undefined;
  }
  try {
    return await approvalChanges({ specDir, base: ref });
  } catch (e) {
    io.out(`Approval changes: can't compare with ${ref}: ${(e as Error).message.split('\n')[0]}`);
    return undefined;
  }
}
