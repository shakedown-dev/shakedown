import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

const run = promisify(execFile);

async function repoRoot(cwd: string): Promise<string> {
  try {
    return (await run('git', ['rev-parse', '--show-toplevel'], { cwd })).stdout.trim();
  } catch {
    return cwd;
  }
}

/** The CODEOWNERS pattern for the spec folder, anchored at the repo root. */
export function codeownersLine(specPath: string, owners: string): string {
  const path = specPath
    .split(sep)
    .join('/')
    .replace(/^\.?\/*/, '')
    .replace(/\/*$/, '');
  return `/${path}/ ${owners.trim()}`;
}

/** Where GitHub looks for CODEOWNERS; the first existing one wins, else `.github/CODEOWNERS`. */
function codeownersFile(root: string): string {
  for (const f of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'])
    if (existsSync(join(root, f))) return join(root, f);
  return join(root, '.github', 'CODEOWNERS');
}

/**
 * `init` (D47): approvals live in the spec folder, and the real guard on them is human review of
 * the pull request. So init offers a CODEOWNERS entry for that folder; with `--codeowners` it
 * writes it. Project files themselves come from your coding agent (`init_project`) or a copy.
 */
export async function init(options: { codeowners?: string; dir: string }, io: Io): Promise<number> {
  const specDir = resolve(io.cwd, options.dir);
  const root = await repoRoot(io.cwd);
  const specPath = relative(root, specDir) || PRODUCT.specDir;
  const hasProject = existsSync(join(specDir, PRODUCT.configFile));
  if (!hasProject) {
    io.out(`No ${PRODUCT.configFile} in ${relative(io.cwd, specDir) || '.'} yet.`);
    io.out(
      `Ask your coding agent to "shake down this app" (it calls init_project over MCP), or copy`,
    );
    io.out(
      `examples/demo-pharmacy/${PRODUCT.specDir}/ and edit ${PRODUCT.configFile}, then \`${PRODUCT.bin} validate\`.`,
    );
    io.out('');
  }
  const file = codeownersFile(root);
  const shown = relative(io.cwd, file).split(sep).join('/');
  if (!options.codeowners) {
    io.out(
      `Approvals are recorded in ${specPath.split(sep).join('/')}/, so pull-request review is what guards them.`,
    );
    io.out(`Recommended: make someone own that folder, and require their review on it:`);
    io.out(`  ${codeownersLine(specPath, '@your-org/your-team')}     (in ${shown})`);
    io.out(`  ${PRODUCT.bin} init --codeowners @your-org/your-team   writes it for you`);
    io.out(
      `Then turn on "Require review from Code Owners" in the branch protection rule for your main branch.`,
    );
    return 0;
  }
  const line = codeownersLine(specPath, options.codeowners);
  const text = await readFile(file, 'utf8').catch(() => '');
  if (text.split(/\r?\n/).some((l) => l.trim() === line)) {
    io.out(`${shown} already has: ${line}`);
    return 0;
  }
  await mkdir(dirname(file), { recursive: true });
  const header = text
    ? ''
    : `# Who must review changes. ${PRODUCT.name} approvals live in its spec folder.\n`;
  await writeFile(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${header}${line}\n`);
  io.out(`Added to ${shown}: ${line}`);
  io.out(
    `Turn on "Require review from Code Owners" in branch protection so this line is enforced.`,
  );
  return 0;
}
