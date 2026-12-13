// Replays a recorded agent session (packages/mcp/test/eval/<app>.yaml) on a fresh copy of the
// demo app and copies the resulting spec folder into examples/<app>/<spec dir>, so demos,
// change-aware selection tests and benchmarks have the files a real first run produces.
//
//   node packages/mcp/scripts/replay-session.mjs demo-marketplace
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { removeOwned } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import { parse } from 'yaml';
import { createMcpServer } from '../dist/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const app = process.argv[2];
if (!app) throw new Error('usage: replay-session.mjs <demo app>');
const { startServer } = await import(
  join(ROOT, 'examples', app, 'dist', 'index.js').replace(/^/, 'file:///').replaceAll('\\', '/')
);
const server = await startServer({ port: 0, allowReset: true });
const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-replay-`));
await cp(join(ROOT, 'examples', app), repo, {
  recursive: true,
  filter: (src) =>
    !/node_modules|[\\/]dist$|[\\/]eval$/.test(src) &&
    ![PRODUCT.specDir, PRODUCT.stateDir].includes(basename(src)),
});
const mcp = createMcpServer({ repoRoot: repo });
const [a, b] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: 'recorded-agent', version: '0' });
await Promise.all([mcp.server.connect(a), client.connect(b)]);
const raw = await readFile(join(ROOT, 'packages/mcp/test/eval', `${app}.yaml`), 'utf8');
const text = raw.replaceAll(['$', '{BASE_URL}'].join(''), server.url);
for (const call of parse(text).calls) {
  const res = await client.callTool({ name: call.tool, arguments: call.args ?? {} }, undefined, {
    timeout: 600_000,
  });
  if (res.isError && !['run_scripts', 'submit_script'].includes(call.tool))
    throw new Error(`${call.tool} failed: ${res.content?.[0]?.text}`);
}
await client.close();
await mcp.close();
await server.close();
// The session ran against a temporary copy on a random port; point the project file at the
// app's own dev server instead.
const DEV = { 'demo-marketplace': 4320, 'demo-pharmacy': 4310, 'demo-social': 4330 };
const projectFile = join(repo, PRODUCT.specDir, PRODUCT.configFile);
const project = (await readFile(projectFile, 'utf8'))
  .replace(/^name: .*$/m, `name: ${app}`)
  .replace(/^baseUrl: .*$/m, `baseUrl: http://127.0.0.1:${DEV[app]}`)
  .replace(/^reset:/m, 'app:\n  start: pnpm dev\n  cwd: .\nreset:');
await writeFile(projectFile, project);
const out = join(ROOT, 'examples', app, PRODUCT.specDir);
await removeOwned(out, join(ROOT, 'examples', app));
await cp(join(repo, PRODUCT.specDir), out, { recursive: true });
await removeOwned(repo, tmpdir());
console.log(`Wrote ${out}`);
