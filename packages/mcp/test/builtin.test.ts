// Built-in mode on the fake provider: the recorded marketplace session, replayed as model
// responses through Shakedown's own loop. No key, no network.
import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from '@shakedown-dev/core';
import { startServer } from '@shakedown-dev/demo-marketplace';
import {
  FakeProvider,
  readModelLedger,
  responsesFromToolCalls,
  summarizeModelLedger,
} from '@shakedown-dev/models';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { runBuiltIn, toolSpecs } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

describe('built-in mode', () => {
  it('exposes every tool as a JSON-schema spec', () => {
    const specs = toolSpecs();
    expect(specs.find((s) => s.name === 'screen_act')?.inputSchema).toMatchObject({
      type: 'object',
    });
    expect(specs.every((s) => !('$schema' in s.inputSchema))).toBe(true);
  });

  it('runs the briefs headlessly on recorded responses and records every call', async () => {
    const server = await startServer({ port: 0, allowReset: true });
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-builtin-`));
    await cp(join(ROOT, 'examples/demo-marketplace'), repo, {
      recursive: true,
      filter: (src) =>
        !/node_modules|[\\/]dist$|[\\/]eval$/.test(src) &&
        !([PRODUCT.specDir, PRODUCT.stateDir] as string[]).includes(basename(src)),
    });
    try {
      const recording = parse(
        (
          await readFile(join(ROOT, 'packages/mcp/test/eval/demo-marketplace.yaml'), 'utf8')
        ).replaceAll('${BASE_URL}', server.url),
      ) as { calls: Array<{ tool: string; args?: Record<string, unknown> }> };
      const fake = new FakeProvider(responsesFromToolCalls(recording.calls));
      const result = await runBuiltIn({ repoRoot: repo, provider: fake, maxTurns: 200 });
      expect(result.stopped).toBe('done');
      expect(result.turns).toBe(recording.calls.length + 1);
      expect(fake.remaining).toBe(0);
      // Every request carried the tools and the brief version; tool results flowed back.
      const last = fake.requests.at(-1);
      expect(last?.tools.length).toBeGreaterThan(20);
      expect(last?.promptVersion).toMatch(/^builtin@1\.0\.0\/run@-$/);
      const project = await loadProject(join(repo, PRODUCT.specDir));
      expect(project.scripts.size).toBe(8); // 6 single-role + the collision Day's buyer and seller
      const byTask = summarizeModelLedger(await readModelLedger(join(repo, PRODUCT.stateDir)));
      expect(Object.keys(byTask).sort()).toEqual(['compile', 'discover', 'plan', 'run', 'setup']);
      expect(Object.values(byTask).reduce((t, x) => t + x.calls, 0)).toBe(
        recording.calls.length + 1,
      );
    } finally {
      await server.close();
    }
  }, 600_000);
});
