// Recordings over MCP (S11): list, read compactly (size measured), teach a brief, replay.
import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpServer, readLedger } from '../src/index.js';

const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

let repo: string;
let client: Client;
let mcp: ReturnType<typeof createMcpServer>;

type Content = Array<{ type: string; text?: string }>;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Content).find((c) => c.type === 'text')?.text ?? '';
  return { text, isError: Boolean(r.isError) };
}

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-mcp-rec-`));
  await cp(PHARMACY, repo, {
    recursive: true,
    filter: (src) => !/node_modules|[\\/]dist$/.test(src) && basename(src) !== PRODUCT.stateDir,
  });
  mcp = createMcpServer({ repoRoot: repo });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-agent', version: '0.0.0' });
  await Promise.all([mcp.server.connect(a), client.connect(b)]);
});

afterAll(async () => {
  await client?.close();
  await mcp?.close();
});

describe('recordings over MCP', () => {
  it('lists recordings and returns one compactly, with the size measured', async () => {
    const list = await call('list_recordings', { role: 'cashier' });
    expect(list.text).toContain('cashier-sale: Role cashier, 8 steps, 2 marked checks');
    const rec = await call('get_recording', { id: 'cashier-sale' });
    expect(rec.isError).toBe(false);
    expect(rec.text).toContain('CHECK check-sale-total: #sale-total text = "50.00"');
    expect(rec.text).toContain('(cite as recording cashier-sale#check-sale-total)');
    expect(rec.text).toContain('observed (not expectations)');
    expect(rec.text).not.toContain('demo-cashier');
    const ledger = await readLedger(join(repo, PRODUCT.stateDir));
    const entry = ledger.find((e) => e.tool === 'get_recording');
    expect(entry?.chars).toBeGreaterThan(0);
    // Compact: well under the full YAML file.
    const yaml = await readFile(
      join(repo, PRODUCT.specDir, 'recordings', 'cashier-sale.yaml'),
      'utf8',
    );
    expect(entry!.chars).toBeLessThan(yaml.length / 2);
    console.log(
      `get_recording cashier-sale: ${entry!.chars} chars (≈${Math.round(entry!.chars / 4)} tokens), file ${yaml.length} chars`,
    );
  });

  it('teaches the plan, compile and extend briefs with recording ids', async () => {
    const plan = await call('get_brief', { id: 'plan', recordings: ['cashier-sale'] });
    expect(plan.text).toContain('brief plan@1.2.0');
    expect(plan.text).toContain('### recordings');
    expect(plan.text).toContain('recording cashier-sale: Role cashier');
    const extend = await call('get_brief', { id: 'extend', recordings: ['cashier-sale'] });
    expect(extend.text).toContain('collisions');
    expect((await call('get_brief', { id: 'extend' })).isError).toBe(true);
    expect((await call('get_brief', { id: 'plan', recordings: ['nope'] })).isError).toBe(true);
    const ctx = await call('plan_context', { role: 'cashier' });
    expect(ctx.text).toContain('recordings of cashier');
  });

  it('replays a recording as draft Day and Script files', async () => {
    const r = await call('replay_recording', { id: 'cashier-sale' });
    expect(r.isError).toBe(false);
    const script = await readFile(
      join(repo, PRODUCT.specDir, 'scripts', 'cashier-sale.yaml'),
      'utf8',
    );
    expect(script).toContain('status: draft');
    expect(script).toContain('expectation: check-sale-total');
    expect((await call('replay_recording', { id: 'cashier-sale' })).isError).toBe(true);
  });
});
