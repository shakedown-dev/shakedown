// Sync points in a single-role Run (D25, D26): signal waits without a partner are skipped and noted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runScripts } from '../src/index.js';
import { fixtureProject, fixtureServer, html, tempDir } from './helpers.js';

const servers: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe('sync points in a single-role Run', () => {
  it('skips a signal wait with no partner, notes it, and still passes', async () => {
    const server = await fixtureServer({ '/': { html: html('<h1 data-testid="t">Hi</h1>') } });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script: `steps:
  - { id: home, action: goto, url: / }
  - { id: wait-partner, action: waitFor, signal: receipt-open }
  - { id: done, action: signal, name: sale-done }
  - { id: title, action: expect, target: { testid: t }, text: Hi }
`,
    });
    const { result, runDir } = await runScripts({
      projectDir: dir,
      outDir: await tempDir(),
      mode: 'ci',
    });
    expect(result.status).toBe('passed');
    const steps = result.shifts[0]!.steps;
    expect(steps.map((s) => s.status)).toEqual(['passed', 'skipped', 'passed', 'passed']);
    expect(steps[1]!.note).toContain('no partner Shift');
    expect(steps[2]!.note).toContain('signal "sale-done" reached');
    const junit = await readFile(join(runDir, 'junit.xml'), 'utf8');
    expect(junit).toContain('<skipped message="skipped: waits for signal');
  });
});
