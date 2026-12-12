// Phase 2 exit check (manual, not part of CI). For each demo app:
//   1. a clean copy with no Shakedown files; the recorded agent session replayed over MCP
//      (Shakedown's share of a first run; a real agent adds its own thinking time),
//   2. the second run with `npx shakedown` from packed tarballs (no AI),
//   3. `shakedown run --verify 10` on every compiled Script,
//   4. `shakedown export --playwright` and plain `npx playwright test`,
//   5. the size ledger by task and the model ledger (must stay empty).
// Usage: node packages/mcp/scripts/exit-check.mjs <work-dir>   (after `pnpm build`)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parse } from 'yaml';
import { createShakedownServer, readLedger, summarizeLedger } from '../dist/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WORK = process.argv[2];
if (!WORK) throw new Error('usage: exit-check.mjs <work-dir>');
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';
const npx = win ? 'npx.cmd' : 'npx';
const secs = (t0) => Math.round((performance.now() - t0) / 100) / 10;
// Async: the demo apps run in this process, so a blocking spawn would stop them answering.
const run = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { shell: win, ...opts });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });

await rm(WORK, { recursive: true, force: true });
const tarballs = join(WORK, 'tarballs');
const install = join(WORK, 'install');
await mkdir(tarballs, { recursive: true });
await mkdir(install, { recursive: true });

// Pack every publishable workspace package, then install them together like `npx` would.
let t0 = performance.now();
execFileSync(
  win ? 'pnpm.cmd' : 'pnpm',
  [
    '-r',
    '--filter',
    './packages/**',
    '--filter',
    './apps/**',
    'pack',
    '--pack-destination',
    tarballs,
  ],
  { cwd: ROOT, stdio: 'ignore', shell: win },
);
const tgz = (await readdir(tarballs))
  .filter((f) => f.endsWith('.tgz'))
  .map((f) => join(tarballs, f));
await writeFile(join(install, 'package.json'), '{ "name": "exit-check", "private": true }\n');
const inst = await run(
  npm,
  ['install', '--no-audit', '--no-fund', ...tgz, '@playwright/test@1.66.0'],
  { cwd: install },
);
if (inst.status !== 0) throw new Error(`npm install failed:\n${inst.stderr}`);
const packSecs = secs(t0);

const results = { packAndInstallSecs: packSecs, packages: tgz.length, apps: {} };

for (const app of ['demo-pharmacy', 'demo-marketplace']) {
  const r = {};
  const { startServer } = await import(
    join(ROOT, 'examples', app, 'dist', 'index.js').replace(/^/, 'file:///').replaceAll('\\', '/')
  );
  const server = await startServer({ port: 0, allowReset: true });
  const repo = join(WORK, app);
  await cp(join(ROOT, 'examples', app), repo, {
    recursive: true,
    filter: (src) =>
      !/node_modules|[\\/]dist$|[\\/]shakedown$|[\\/]\.shakedown$|[\\/]eval$/.test(src),
  });
  r.handWrittenFilesAtStart = existsSync(join(repo, 'shakedown')) ? 'shakedown/ exists' : 0;

  // 1. First run: the recorded agent session over MCP.
  t0 = performance.now();
  const shakedown = createShakedownServer({ repoRoot: repo });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'recorded-agent', version: '0' });
  await Promise.all([shakedown.server.connect(a), client.connect(b)]);
  const raw = await readFile(join(ROOT, 'packages/mcp/test/eval', `${app}.yaml`), 'utf8');
  const text = raw.replaceAll(['
  for (const call of parse(text).calls) {
    const res = await client.callTool({ name: call.tool, arguments: call.args ?? {} });
    if (res.isError) throw new Error(`${app}: ${call.tool} failed: ${res.content?.[0]?.text}`);
  }
  await client.close();
  await shakedown.close();
  r.firstRunShakedownSecs = secs(t0);
  const byTask = summarizeLedger(await readLedger(join(repo, '.shakedown')));
  r.toolOutputByTask = Object.fromEntries(
    Object.entries(byTask).map(([k, v]) => [
      k,
      { calls: v.calls, chars: v.chars, tokens: v.tokens },
    ]),
  );
  r.toolOutputTotal = Object.values(byTask).reduce(
    (t, x) => ({ chars: t.chars + x.chars, tokens: t.tokens + x.tokens }),
    { chars: 0, tokens: 0 },
  );

  // 2. Second run: `npx shakedown` from the packed CLI, no AI.
  const ledgerBefore = (await readFile(join(repo, '.shakedown', 'agent-ledger.jsonl'), 'utf8'))
    .length;
  t0 = performance.now();
  const second = await run(npx, ['--prefix', install, 'shakedown', '--mode', 'draft'], {
    cwd: repo,
  });
  r.secondRunSecs = secs(t0);
  r.secondRunOutput = second.stdout.split('\n').filter((l) => /^[✓✗■]|Mode|no AI/.test(l));
  r.secondRunModelCalls = existsSync(join(repo, '.shakedown', 'model-ledger.jsonl'))
    ? 'model ledger exists'
    : 0;
  r.secondRunAgentLedgerGrowth =
    (await readFile(join(repo, '.shakedown', 'agent-ledger.jsonl'), 'utf8')).length - ledgerBefore;

  // 3. Determinism: 10 runs.
  t0 = performance.now();
  const verify = await run(
    npx,
    ['--prefix', install, 'shakedown', 'run', 'shakedown', '--verify', '10', '--mode', 'draft'],
    { cwd: repo },
  );
  r.verify10Secs = secs(t0);
  r.verify10 = (verify.stdout + verify.stderr)
    .split('\n')
    .find((l) => /Repeatable|Not repeatable/.test(l));

  // 4. Export and plain Playwright.
  const exp = await run(
    npx,
    ['--prefix', install, 'shakedown', 'export', 'shakedown', '--playwright'],
    { cwd: repo },
  );
  r.export = exp.stdout.split('\n').find((l) => l.includes('Exported'));
  // Like a real repo: @playwright/test is the app's own dev dependency, nothing from Shakedown.
  await run(npm, ['install', '--no-save', '--no-audit', '--no-fund', '@playwright/test@1.66.0'], {
    cwd: repo,
  });
  const pw = await run(
    npx,
    ['playwright', 'test', '-c', join('e2e', 'shakedown'), '--reporter=line'],
    {
      cwd: repo,
      env: { ...process.env, SHAKEDOWN_BASE_URL: server.url, FORCE_COLOR: '0' },
    },
  );
  r.playwright = (pw.stdout.match(/\d+ (passed|failed)/g) ?? []).join(', ');
  r.playwrightFailures = (pw.stdout.match(/^\s+\d+\) .*$/gm) ?? []).map((l) =>
    l.trim().replace(/\s*─+$/, ''),
  );

  await server.close();
  results.apps[app] = r;
}

const out = join(WORK, 'exit-check.json');
await writeFile(out, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
, '{BASE_URL}'].join(''), server.url);
  for (const call of parse(text).calls) {
    const res = await client.callTool({ name: call.tool, arguments: call.args ?? {} });
    if (res.isError) throw new Error(`${app}: ${call.tool} failed: ${res.content?.[0]?.text}`);
  }
  await client.close();
  await shakedown.close();
  r.firstRunShakedownSecs = secs(t0);
  const byTask = summarizeLedger(await readLedger(join(repo, '.shakedown')));
  r.toolOutputByTask = Object.fromEntries(
    Object.entries(byTask).map(([k, v]) => [
      k,
      { calls: v.calls, chars: v.chars, tokens: v.tokens },
    ]),
  );
  r.toolOutputTotal = Object.values(byTask).reduce(
    (t, x) => ({ chars: t.chars + x.chars, tokens: t.tokens + x.tokens }),
    { chars: 0, tokens: 0 },
  );

  // 2. Second run: `npx shakedown` from the packed CLI, no AI.
  const ledgerBefore = (await readFile(join(repo, '.shakedown', 'agent-ledger.jsonl'), 'utf8'))
    .length;
  t0 = performance.now();
  const second = await run(npx, ['--prefix', install, 'shakedown', '--mode', 'draft'], {
    cwd: repo,
  });
  r.secondRunSecs = secs(t0);
  r.secondRunOutput = second.stdout.split('\n').filter((l) => /^[✓✗■]|Mode|no AI/.test(l));
  r.secondRunModelCalls = existsSync(join(repo, '.shakedown', 'model-ledger.jsonl'))
    ? 'model ledger exists'
    : 0;
  r.secondRunAgentLedgerGrowth =
    (await readFile(join(repo, '.shakedown', 'agent-ledger.jsonl'), 'utf8')).length - ledgerBefore;

  // 3. Determinism: 10 runs.
  t0 = performance.now();
  const verify = await run(
    npx,
    ['--prefix', install, 'shakedown', 'run', 'shakedown', '--verify', '10', '--mode', 'draft'],
    { cwd: repo },
  );
  r.verify10Secs = secs(t0);
  r.verify10 = (verify.stdout + verify.stderr)
    .split('\n')
    .find((l) => /Repeatable|Not repeatable/.test(l));

  // 4. Export and plain Playwright.
  const exp = await run(
    npx,
    ['--prefix', install, 'shakedown', 'export', 'shakedown', '--playwright'],
    { cwd: repo },
  );
  r.export = exp.stdout.split('\n').find((l) => l.includes('Exported'));
  // Like a real repo: @playwright/test is the app's own dev dependency, nothing from Shakedown.
  await run(npm, ['install', '--no-save', '--no-audit', '--no-fund', '@playwright/test@1.66.0'], {
    cwd: repo,
  });
  const pw = await run(
    npx,
    ['playwright', 'test', '-c', join('e2e', 'shakedown'), '--reporter=line'],
    {
      cwd: repo,
      env: { ...process.env, SHAKEDOWN_BASE_URL: server.url, FORCE_COLOR: '0' },
    },
  );
  r.playwright = (pw.stdout.match(/\d+ (passed|failed)/g) ?? []).join(', ');
  r.playwrightFailures = (pw.stdout.match(/^\s+\d+\) .*$/gm) ?? []).map((l) =>
    l.trim().replace(/\s*─+$/, ''),
  );

  await server.close();
  results.apps[app] = r;
}

const out = join(WORK, 'exit-check.json');
await writeFile(out, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
