// End to end over MCP: the SDK client plays the coding agent, with scripted (recorded) answers.
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allTools, BRIEFS, createMcpServer, readLedger, summarizeLedger } from '../src/index.js';

const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

let demo: RunningServer;
let repo: string;
let client: Client;
let mcp: ReturnType<typeof createMcpServer>;

type Content = Array<{ type: string; text?: string }>;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Content).find((c) => c.type === 'text')?.text ?? '';
  return { text, isError: Boolean(r.isError), content: r.content as Content };
}

beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
  // A fresh clone of the app with no Shakedown files: zero hand-written files.
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-mcp-`));
  await cp(PHARMACY, repo, {
    recursive: true,
    filter: (src) => !/node_modules|[\\/]dist$/.test(src) && basename(src) !== PRODUCT.specDir,
  });
  mcp = createMcpServer({ repoRoot: repo });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-agent', version: '0.0.0' });
  await Promise.all([mcp.server.connect(a), client.connect(b)]);
});

afterAll(async () => {
  await client?.close();
  await mcp?.close();
  await demo?.close();
});

describe('MCP server', () => {
  it('lists every tool with a description and tells the agent where to start', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      allTools()
        .map((t) => t.name)
        .sort(),
    );
    for (const t of tools) expect(t.description?.length).toBeGreaterThan(20);
    expect(client.getInstructions()).toContain('next_task');
  });

  it('every brief names only tools that exist', () => {
    const names = new Set(allTools().map((t) => t.name));
    for (const brief of Object.values(BRIEFS))
      for (const tool of [...brief.tools, brief.output.submitWith]) expect(names).toContain(tool);
  });

  it('walks setup -> discover with the guided job, measuring every result', async () => {
    const setup = await call('next_task');
    expect(setup.text).toContain('init_project');
    expect(setup.text).toMatch(/(npm run|pnpm) dev/);

    const refused = await call('init_project', { baseUrl: 'https://example.com' });
    expect(refused.isError).toBe(true);
    const badStart = await call('init_project', { baseUrl: demo.url, start: 'rm -rf /' });
    expect(badStart.isError).toBe(true);
    expect(badStart.text).toContain(`not a start command ${PRODUCT.name} detected`);

    const init = await call('init_project', { baseUrl: demo.url, resetPath: '/__reset' });
    expect(init.text).toContain(`Wrote ${PRODUCT.specDir}/${PRODUCT.configFile}`);

    const discover = await call('next_task');
    expect(discover.text).toContain('brief discover@');
    expect(discover.text).toContain('submit_product_map');

    const scan = await call('scan_repo');
    expect(scan.text).toContain('POST /sell');
    const submit = await call('submit_product_map', {
      yaml: `app: { description: A pharmacy till with stock receiving. }
features:
  - { id: sell, name: Sell items, routes: [/sell, /sales/:id], roles: [cashier, pharmacist] }
  - { id: receive-delivery, name: Receive deliveries, routes: [/receive, /receipts/:id], roles: [stock_manager] }
roles:
  - { id: cashier, name: Cashier }
  - { id: pharmacist, name: Pharmacist }
  - { id: stock_manager, name: Stock manager }
`,
    });
    expect(submit.isError).toBe(false);
    expect(submit.text).toMatch(new RegExp(`\\[${PRODUCT.slug}: \\d+ chars ≈ \\d+ tokens\\]$`));

    const after = await call('next_task');
    expect(after.text).toContain(
      'Roles without a normal and a busy Day: cashier, pharmacist, stock_manager',
    );
    expect(after.text).toContain('brief plan@');

    const ledger = await readLedger(join(repo, PRODUCT.stateDir));
    const byTask = summarizeLedger(ledger);
    expect(byTask.discover?.calls).toBeGreaterThanOrEqual(2);
    expect(byTask.setup?.calls).toBeGreaterThanOrEqual(1);
    // The whole setup + discovery exchange stays small.
    const total = Object.values(byTask).reduce((t, x) => t + x.tokens, 0);
    expect(total).toBeLessThan(3000);
  });

  it('drives the app through the perception ladder with batched actions', async () => {
    const open = await call('screen_open', { name: 'cashier', path: '/login' });
    expect(open.text).toContain('#login-username');
    const act = await call('screen_act', {
      name: 'cashier',
      actions: [
        { action: 'fill', target: { testid: 'login-username' }, value: 'cashier1' },
        { action: 'fill', target: { testid: 'login-password' }, value: 'demo-cashier' },
        { action: 'click', target: { testid: 'login-submit' } },
      ],
    });
    expect(act.isError).toBe(false);
    expect(act.text).toContain('3 click ok  target: { testid: login-submit }');
    // A new page: the diff falls back to the full compact view, which is smaller.
    expect(act.text).toContain('location: /sell');
    expect(act.text).not.toContain('demo-cashier');

    const look = await call('screen_look', { name: 'cashier' });
    const ref = /(e\d+) combobox "Product"/.exec(look.text)?.[1];
    expect(ref).toBeDefined();
    const sale = await call('screen_act', {
      name: 'cashier',
      actions: [
        { action: 'select', ref, value: 'PARA-500' },
        { action: 'fill', target: { testid: 'sell-qty' }, value: '10' },
        { action: 'click', target: { testid: 'sell-submit' } },
      ],
    });
    expect(sale.text).toContain('1 select ok  target: { testid: sell-product }');
    const total = await call('screen_query', { name: 'cashier', testid: 'sale-total' });
    expect(total.text).toContain('"200.00"'); // the planted bug, seen by the agent

    const crop = await call('screen_crop', {
      name: 'cashier',
      ref: /(e\d+) generic "200.00"/.exec(total.text)?.[1],
    });
    expect(crop.content.some((c) => c.type === 'image')).toBe(true);
    expect(crop.text).toMatch(/image\(s\) ≈ \d+ tokens/);
  });

  it('runs Scripts and reports, with no AI involved', async () => {
    await cp(join(PHARMACY, PRODUCT.specDir, 'scripts'), join(repo, PRODUCT.specDir, 'scripts'), {
      recursive: true,
    });
    await cp(join(PHARMACY, PRODUCT.specDir, 'roles'), join(repo, PRODUCT.specDir, 'roles'), {
      recursive: true,
    });
    await cp(join(PHARMACY, PRODUCT.specDir, 'days'), join(repo, PRODUCT.specDir, 'days'), {
      recursive: true,
    });
    // The demo's own project file carries the seeded test accounts the Scripts use.
    const project = (
      await readFile(join(PHARMACY, PRODUCT.specDir, PRODUCT.configFile), 'utf8')
    ).replace(/baseUrl: .*/, `baseUrl: ${demo.url}`);
    await writeFile(join(repo, PRODUCT.specDir, PRODUCT.configFile), project);
    const run = await call('run_scripts', { scripts: ['cashier-bulk-sale'] });
    expect(run.text).toContain('Mode: draft');
    expect(run.text).toContain(
      'expected [data-testid="sale-total"] text "225.00" but got "200.00"',
    );
    const report = await call('report');
    expect(report.text).toContain('Findings (1)');
    const ledger = await readFile(join(repo, PRODUCT.stateDir, 'agent-ledger.jsonl'), 'utf8');
    expect(ledger).toContain('"tool":"run_scripts"');
  });
});
