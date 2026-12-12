/**
 * The Phase 2 eval. A fake agent replays a recorded session (the exact tool calls and
 * submissions a coding agent made against the briefs) over MCP on a fresh copy of each demo
 * app with no Shakedown files, then the outcome is graded against the app's answer key:
 * role pack, test inventory, test links and gaps, the planted single-role bug, repeatability,
 * and the size of everything Shakedown returned to the agent.
 */
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadProject } from '@shakedown-dev/core';
import { startServer as startMarketplace } from '@shakedown-dev/demo-marketplace';
import { startServer as startPharmacy } from '@shakedown-dev/demo-pharmacy';
import { startServer as startSocial } from '@shakedown-dev/demo-social';
import type { RunResult } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createMcpServer, readLedger, summarizeLedger } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface Recording {
  app: string;
  calls: Array<{ tool: string; args?: Record<string, unknown> }>;
}
interface AnswerKey {
  rolePack: string;
  tests: number;
  /** The planted single-role bug, if the app has one (the agent-loop demo branch removes it). */
  bug?: { script: string; step: string; failedCheck: string };
  /** The planted collision (Phase 4): the multi-user Day and the invariant that must catch it. */
  collision?: { day: string; invariant: string; checkpoint: string };
  links: Record<string, string[]>;
  gaps: string[];
}

/** First-run budget for everything Shakedown returns to the agent, in estimated tokens. */
// Since Phase 4 a first run also plans and compiles one multi-user Day (and, on the pharmacy,
// extends a recording): measured ~13.3k (pharmacy) and ~11.9k (marketplace).
const FIRST_RUN_BUDGET = 15_000;

/**
 * `keep`: spec files a developer made before asking the agent (S11): the pharmacy session starts
 * from one recorded cashier sale, and the agent extends it into the collision Day.
 */
const APPS = [
  { name: 'demo-pharmacy', start: startPharmacy, keep: ['recordings'] },
  { name: 'demo-marketplace', start: startMarketplace, keep: [] as string[] },
  { name: 'demo-social', start: startSocial, keep: [] as string[] },
];

for (const app of APPS) {
  describe(`eval: ${app.name}`, () => {
    it('goes from a clean repo to a graded report with zero hand-written files', async () => {
      const server = await app.start({ port: 0, allowReset: true });
      const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-eval-${app.name}-`));
      await cp(join(ROOT, 'examples', app.name), repo, {
        recursive: true,
        filter: (src) =>
          !/node_modules|[\\/]dist$|[\\/]eval$/.test(src) &&
          !([PRODUCT.specDir, PRODUCT.stateDir] as string[]).includes(basename(src)),
      });
      for (const dir of app.keep)
        await cp(
          join(ROOT, 'examples', app.name, PRODUCT.specDir, dir),
          join(repo, PRODUCT.specDir, dir),
          {
            recursive: true,
          },
        );
      const mcp = createMcpServer({ repoRoot: repo });
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'recorded-agent', version: '0.0.0' });
      await Promise.all([mcp.server.connect(a), client.connect(b)]);
      try {
        const text = (
          await readFile(join(ROOT, 'packages/mcp/test/eval', `${app.name}.yaml`), 'utf8')
        ).replaceAll('${BASE_URL}', server.url);
        const recording = parse(text) as Recording;
        const key = parse(
          await readFile(join(ROOT, 'examples', app.name, 'eval', 'answer-key.yaml'), 'utf8'),
        ) as AnswerKey;

        // 1. Replay: every recorded call must succeed.
        for (const [i, call] of recording.calls.entries()) {
          // Crowd replays at the default rate limit take minutes; agents set their own timeouts.
          const r = await client.callTool(
            { name: call.tool, arguments: call.args ?? {} },
            undefined,
            {
              timeout: 600_000,
            },
          );
          const out =
            (r.content as Array<{ type: string; text?: string }>).find((c) => c.type === 'text')
              ?.text ?? '';
          if (r.isError) throw new Error(`call ${i + 1} ${call.tool} failed:\n${out}`);
        }

        // 2. Discovery: the right role pack and the full test inventory, all static.
        const project = await loadProject(join(repo, PRODUCT.specDir));
        expect(project.issues).toEqual([]);
        const map = parse(await readFile(join(repo, PRODUCT.specDir, 'product-map.yaml'), 'utf8'));
        expect(map.rolePacks[0].id).toBe(key.rolePack);
        expect(map.tests).toHaveLength(key.tests);
        expect(map.tests.every((t: { provenance: string }) => t.provenance === 'static')).toBe(
          true,
        );

        // 3. Planning: test links and gaps match the documented coverage.
        const step = (ref: string) => {
          const [dayId, stepId] = ref.split('/');
          const s = project.days.get(dayId as string)?.steps.find((x) => x.id === stepId);
          if (!s) throw new Error(`answer key names a missing step: ${ref}`);
          return s;
        };
        for (const [ref, expected] of Object.entries(key.links)) {
          const links = step(ref).testLinks;
          expect(
            links
              .filter((l) => l.source === 'static')
              .map((l) => l.ref)
              .sort(),
            ref,
          ).toEqual([...expected].sort());
          expect(
            links.filter((l) => l.source !== 'static'),
            ref,
          ).toEqual([]);
        }
        for (const ref of key.gaps) expect(step(ref).testLinks, ref).toEqual([]);
        for (const day of project.days.values()) expect(day.status).toBe('draft');

        // 4. Compiling and running: every Day has a Script, the planted bug is reached, and
        //    nothing else fails. The last run.json is from run_scripts.
        expect([...project.days.keys()].sort()).toEqual(
          [...new Set([...project.scripts.values()].map((s) => s.script.day))].sort(),
        );
        for (const day of project.days.values())
          for (const role of day.roles)
            expect(
              [...project.scripts.values()].some(
                (s) => s.script.day === day.id && s.script.role === role,
              ),
              `${day.id} has a Script for ${role}`,
            ).toBe(true);
        const runs = (await import('node:fs/promises')).readdir(
          join(repo, PRODUCT.stateDir, 'runs'),
        );
        const last = (await runs).sort().at(-1) as string;
        const run = JSON.parse(
          await readFile(join(repo, PRODUCT.stateDir, 'runs', last, 'run.json'), 'utf8'),
        ) as RunResult;
        expect(run.options.mode).toBe('draft');
        // A crowd Role's Script runs once per member (D52).
        const expectedShifts = [...project.scripts.values()].reduce(
          (n, s) => n + (project.roles.get(s.script.role)?.count ?? 1),
          0,
        );
        expect(run.shifts).toHaveLength(expectedShifts);
        // Every expectation the recorded agent wrote cites a real source, so the planted bug is
        // a Finding and nothing is left for a human to look at (D40).
        const exps = [...project.days.values()].flatMap((d) =>
          d.steps.flatMap((s) => s.expectations),
        );
        expect(exps.length).toBeGreaterThan(5);
        expect(exps.filter((e) => !e.source)).toEqual([]);
        expect(run.needsLook).toEqual([]);
        const bug = key.bug;
        const collision = key.collision;
        const appFindings = run.findings.filter((f) => f.kind !== 'invariant');
        if (bug) expect(appFindings.map((f) => f.stepId)).toContain(bug.step);
        else expect(appFindings).toEqual([]);
        // The collision is caught by its invariant in its multi-user world, and nowhere else:
        // never by a single-role world.
        const broken = (run.invariants ?? []).filter((c) => c.status !== 'passed');
        if (collision) {
          expect(broken.map((c) => `${c.world}:${c.id}@${c.checkpoint}`)).toContain(
            `${collision.day}:${collision.invariant}@${collision.checkpoint}`,
          );
          expect(
            broken.every((c) => c.world === collision.day),
            'only the multi-user world',
          ).toBe(true);
          expect(
            broken.every((c) => c.status === 'failed'),
            'a cited rule: a Finding',
          ).toBe(true);
          expect(
            run.findings.some(
              (f) => f.kind === 'invariant' && f.title.includes(collision.invariant),
            ),
          ).toBe(true);
        } else expect(broken).toEqual([]);
        // A planted bug is about the app, never "the UI changed" (D43), even when its symptom
        // is a missing element.
        if (bug) expect(run.findings.find((f) => f.stepId === bug.step)?.kind).not.toBe('drift');
        for (const shift of run.shifts) {
          if (bug && shift.script === bug.script) {
            const failed = shift.steps.find((s) => s.status === 'failed');
            expect(failed?.id).toBe(bug.step);
            expect(failed?.failedCheck).toBe(bug.failedCheck);
          } else {
            expect(shift.status, shift.script).toBe('passed');
          }
        }

        // 5. Size of everything Shakedown returned to the agent, by task.
        const byTask = summarizeLedger(await readLedger(join(repo, PRODUCT.stateDir)));
        const total = Object.values(byTask).reduce((t, x) => t + x.tokens, 0);
        // Written for the exit-check report (test/.out is git-ignored).
        const out = fileURLToPath(new URL('./.out', import.meta.url));
        await mkdir(out, { recursive: true });
        await writeFile(
          join(out, `eval-${app.name}.json`),
          JSON.stringify({ byTask, total }, null, 2),
        );
        expect(total).toBeLessThan(FIRST_RUN_BUDGET);
      } finally {
        await client.close();
        await mcp.close();
        await server.close();
      }
    }, 600_000);
  });
}
