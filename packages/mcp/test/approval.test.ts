/**
 * Approval stays human (D39). Through MCP an agent can only ask: no tool approves, rejects or
 * confirms, and whatever review fields a submission carries are dropped.
 */
import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createToolContext, readApprovalRequests, type ToolDefinition } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { allTools } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PHARMACY = join(ROOT, 'examples/demo-pharmacy');
const AI_SIDE = [
  'mcp',
  'discovery',
  'planner',
  'compiler',
  'healer',
  'recorder',
  'triage',
  'models',
];
const HUMAN_ONLY = ['approve', 'reject', 'confirmExpectations', 'setReviewFields', 'gitUser'];

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile() && e.name.endsWith('.ts')) out.push(join(e.parentPath, e.name));
  }
  return out;
}

async function project() {
  const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-approval-`));
  await cp(join(PHARMACY, PRODUCT.specDir), join(repo, PRODUCT.specDir), { recursive: true });
  const ctx = createToolContext({ repoRoot: repo });
  return { repo, ctx };
}

const tool = (name: string) => {
  const t = allTools().find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t as unknown as ToolDefinition<Record<string, unknown>>;
};

describe('no MCP tool can approve', () => {
  it('offers only request_approval among review-like tools', () => {
    const reviewLike = allTools()
      .map((t) => t.name)
      .filter((n) => /approv|reject|confirm|review|sign/i.test(n));
    expect(reviewLike).toEqual(['request_approval']);
  });

  it('no AI-side package imports the human review functions or writes review fields', async () => {
    const offenders: string[] = [];
    for (const pkg of AI_SIDE) {
      for (const file of await sources(join(ROOT, 'packages', pkg, 'src'))) {
        const text = await readFile(file, 'utf8');
        for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@[^/]+\/core'/g)) {
          const names = (m[1] ?? '').split(',').map((s) => s.replace(/^\s*type\s+/, '').trim());
          for (const n of names)
            if (HUMAN_ONLY.includes(n)) offenders.push(`${file}: imports ${n}`);
        }
        if (
          /['"`](approvedBy|approvedAt|approvedHash|rejectedBy|confirmedBy|confirmedAt)['"`]/.test(
            text,
          )
        )
          offenders.push(`${file}: names a review field`);
        if (/status:\s*['"`]approved['"`]/.test(text))
          offenders.push(`${file}: writes status approved`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('submit_script saves a draft whatever review fields the agent sends', async () => {
    const { repo, ctx } = await project();
    const file = join(repo, PRODUCT.specDir, 'scripts', 'stock-manager-receive.yaml');
    const yaml = `${await readFile(file, 'utf8')}
approvedBy: an-agent
approvedAt: 2026-12-12T00:00:00Z
approvedHash: 0123456789abcdef
`.replace('status: draft', 'status: approved');
    await tool('submit_script')
      .run({ yaml, runs: 2 }, ctx)
      .catch(() => undefined);
    const saved = await readFile(file, 'utf8');
    expect(saved).toContain('status: draft');
    expect(saved).not.toMatch(/approvedBy|approvedHash|approvedAt/);
    await ctx.close();
  });

  it('request_approval only records the ask and points at the human paths', async () => {
    const { repo, ctx } = await project();
    const before = await readFile(join(repo, PRODUCT.specDir, 'days', 'busy-evening.yaml'), 'utf8');
    const r = await tool('request_approval').run({ ids: ['busy-evening'], note: 'new Day' }, ctx);
    const text = r.text;
    expect(r.isError).not.toBe(true);
    expect(text).toContain(`${PRODUCT.bin} approve busy-evening`);
    expect(text).toContain('only a human can approve');
    expect(await readFile(join(repo, PRODUCT.specDir, 'days', 'busy-evening.yaml'), 'utf8')).toBe(
      before,
    );
    const requests = await readApprovalRequests(ctx.stateDir);
    expect(requests[0]?.items).toEqual([{ kind: 'Day', id: 'busy-evening' }]);
    await ctx.close();
  });
});
