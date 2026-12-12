// End-to-end tests against the demo-pharmacy app with a real browser.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { RunEventBus } from '@shakedown-dev/core';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RunSetupError, runScripts, verifyRuns } from '../src/index.js';
import { copyDemoSpec, DEMO_SPEC, tempDir } from './helpers.js';

let demo: RunningServer;
beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
});
afterAll(async () => {
  await demo?.close();
});

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

async function run(scripts: string[], extra: Partial<Parameters<typeof runScripts>[0]> = {}) {
  return runScripts({
    projectDir: DEMO_SPEC,
    scripts,
    baseUrl: demo.url,
    outDir: await tempDir(),
    ...extra,
  });
}

describe('planted single-role bug', () => {
  it('catches the doubled bulk discount, with screenshot, DOM, logs and trace', async () => {
    const { result, runDir } = await run(['cashier-bulk-sale']);
    expect(result.status).toBe('failed');
    const shift = result.shifts[0]!;
    const failing = shift.steps.find((s) => s.status === 'failed')!;
    expect(failing.id).toBe('total-is-right');
    expect(failing.failedCheck).toBe('expect text');
    expect(failing.error).toContain('"225.00"');
    expect(failing.error).toContain('"200.00"');
    expect(shift.steps.slice(failing.index + 1).every((s) => s.status === 'skipped')).toBe(true);

    for (const file of Object.values(failing.evidence)) {
      expect(await exists(join(runDir, file!))).toBe(true);
    }
    expect(Object.keys(failing.evidence).sort()).toEqual([
      'console',
      'dom',
      'network',
      'screenshot',
    ]);
    const dom = await readFile(join(runDir, failing.evidence.dom!), 'utf8');
    expect(dom).toContain('data-testid="sale-total">200.00<');
    expect(shift.traces).toHaveLength(1);

    const finding = result.findings[0]!;
    expect(finding).toMatchObject({
      kind: 'assertion',
      severity: 'wrong-value',
      stepId: 'total-is-right',
    });
    expect(finding.evidence).toContain(shift.traces[0]);

    const junit = await readFile(join(runDir, 'junit.xml'), 'utf8');
    expect(junit).toContain('<failure');
    expect(JSON.parse(await readFile(join(runDir, 'run.json'), 'utf8')).runId).toBe(result.runId);
  });

  it('the correct path passes, and keeps no evidence by default', async () => {
    const { result, runDir } = await run(['cashier-small-sale']);
    expect(result.status).toBe('passed');
    expect(result.shifts[0]!.traces).toEqual([]);
    expect(await exists(join(runDir, 'shifts'))).toBe(false);
  });
});

describe('screenshot policy', () => {
  const screenshotsIn = (result: Awaited<ReturnType<typeof run>>['result']) =>
    result.shifts[0]!.steps.filter((s) => s.evidence.screenshot).map((s) => s.id);

  it('issues (default) captures only the failing step', async () => {
    const { result } = await run(['cashier-bulk-sale']);
    expect(result.options.screenshots).toBe('issues');
    expect(screenshotsIn(result)).toEqual(['total-is-right']);
  });

  it('all captures every step that ran', async () => {
    const { result } = await run(['cashier-bulk-sale'], { screenshots: 'all' });
    const ran = result.shifts[0]!.steps.filter((s) => s.status !== 'skipped').map((s) => s.id);
    expect(screenshotsIn(result)).toEqual(ran);
  });

  it('none captures no screenshots but keeps failure evidence', async () => {
    const { result } = await run(['cashier-bulk-sale'], { screenshots: 'none' });
    expect(screenshotsIn(result)).toEqual([]);
    const failing = result.shifts[0]!.steps.find((s) => s.status === 'failed')!;
    expect(failing.evidence.dom).toBeDefined();
  });

  it('evidence none keeps no traces or logs', async () => {
    const { result } = await run(['cashier-bulk-sale'], { screenshots: 'none', evidence: 'none' });
    const failing = result.shifts[0]!.steps.find((s) => s.status === 'failed')!;
    expect(failing.evidence).toEqual({});
    expect(result.shifts[0]!.traces).toEqual([]);
  });
});

describe('secrets', () => {
  it('never writes the password into evidence or the trace', async () => {
    const { runDir } = await run(['cashier-bulk-sale'], { screenshots: 'all', evidence: 'full' });
    const { inflateRawSync } = await import('node:zlib');
    const files = await readdir(runDir, { recursive: true, withFileTypes: true });
    for (const f of files.filter((e) => e.isFile())) {
      const buf = await readFile(join(f.parentPath, f.name));
      expect(buf.includes('demo-cashier'), f.name).toBe(false);
      if (f.name.endsWith('.zip')) {
        // Inflate every entry and look inside too.
        let p = 0;
        let found = false;
        let entries = 0;
        while (buf.readUInt32LE(p) === 0x04034b50) {
          const csize = buf.readUInt32LE(p + 18);
          const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
          const data = inflateRawSync(buf.subarray(start, start + csize));
          if (data.includes('demo-cashier')) found = true;
          entries++;
          p = start + csize;
        }
        expect(entries).toBeGreaterThan(2);
        expect(found).toBe(false);
      }
    }
  });
});

describe('review gate', () => {
  it('ci mode refuses a draft Script before any browser opens', async () => {
    const launch = vi.fn();
    const err = await run(['stock-manager-receive'], { launch, mode: 'ci' }).catch((e) => e);
    expect(err).toBeInstanceOf(RunSetupError);
    expect(err.kind).toBe('review-gate');
    expect(err.message).toContain('Script "stock-manager-receive" is draft');
    expect(err.message).toContain('--allow-unapproved');
    expect(launch).not.toHaveBeenCalled();
  });

  it('ci mode refuses an approved Script whose Day is not approved', async () => {
    const dir = await copyDemoSpec();
    const dayFile = join(dir, 'days', 'normal-morning.yaml');
    const { writeFile } = await import('node:fs/promises');
    const day = (await readFile(dayFile, 'utf8'))
      .replace('status: approved', 'status: draft')
      .replace(/approvedBy:.*\n/, '')
      .replace(/approvedAt:.*\n/, '');
    await writeFile(dayFile, day);
    const err = await runScripts({
      projectDir: dir,
      scripts: ['cashier-small-sale'],
      baseUrl: demo.url,
      outDir: await tempDir(),
      mode: 'ci',
    }).catch((e) => e);
    expect(err.kind).toBe('review-gate');
    expect(err.message).toContain('Day "normal-morning" is draft');
  });

  it('an approved Day edited after approval is a draft again (ci refuses it)', async () => {
    const dir = await copyDemoSpec();
    const dayFile = join(dir, 'days', 'normal-morning.yaml');
    const { writeFile } = await import('node:fs/promises');
    const text = await readFile(dayFile, 'utf8');
    // A comment changes nothing a reviewer approved; a changed description does.
    await writeFile(dayFile, `# reviewed\n${text}`);
    const ok = await runScripts({
      projectDir: dir,
      scripts: ['cashier-small-sale'],
      baseUrl: demo.url,
      outDir: await tempDir(),
      mode: 'ci',
    });
    expect(ok.result.status).toBe('passed');
    await writeFile(dayFile, text.replace('A quiet morning.', 'A busy morning.'));
    const err = await runScripts({
      projectDir: dir,
      scripts: ['cashier-small-sale'],
      baseUrl: demo.url,
      outDir: await tempDir(),
      mode: 'ci',
    }).catch((e) => e);
    expect(err.kind).toBe('review-gate');
    expect(err.message).toContain(
      'Day "normal-morning" is changed since demo-reviewer approved it',
    );
  });

  it('ci mode runs with --allow-unapproved and records the flag in run.json and junit.xml', async () => {
    const { result, runDir } = await run(['stock-manager-receive'], {
      allowUnapproved: true,
      mode: 'ci',
    });
    expect(result.status).toBe('passed');
    expect(result.options.allowUnapproved).toBe(true);
    expect(result.options.unapprovedScripts).toEqual(['stock-manager-receive']);
    expect(result.shifts[0]!.scriptStatus).toBe('draft');
    const junit = await readFile(join(runDir, 'junit.xml'), 'utf8');
    expect(junit).toContain('<property name="allowUnapproved" value="true"/>');
  });

  it('records allowUnapproved: false on a normal Run', async () => {
    const { result } = await run(['cashier-small-sale'], { mode: 'ci' });
    expect(result.options.allowUnapproved).toBe(false);
    expect(result.options.mode).toBe('ci');
  });

  it('draft mode runs a draft Script without a flag and labels the Run draft', async () => {
    const { result, runDir } = await run(['stock-manager-receive'], { mode: 'draft' });
    expect(result.status).toBe('passed');
    expect(result.options.mode).toBe('draft');
    expect(result.options.allowUnapproved).toBe(false);
    expect(result.options.unapprovedScripts).toEqual(['stock-manager-receive']);
    const junit = await readFile(join(runDir, 'junit.xml'), 'utf8');
    expect(junit).toContain(`<testsuites name="DRAFT ${PRODUCT.slug}`);
    const json = JSON.parse(await readFile(join(runDir, 'run.json'), 'utf8'));
    expect(json.options.mode).toBe('draft');
  });

  it('signoff mode refuses drafts and --allow-unapproved, and forces full evidence', async () => {
    const launch = vi.fn();
    const draft = await run(['stock-manager-receive'], { launch, mode: 'signoff' }).catch((e) => e);
    expect(draft.kind).toBe('review-gate');
    expect(draft.message).toContain('signoff mode');
    const flag = await run(['cashier-small-sale'], {
      launch,
      mode: 'signoff',
      allowUnapproved: true,
    }).catch((e) => e);
    expect(flag.message).toContain('--allow-unapproved is not allowed in signoff mode');
    expect(launch).not.toHaveBeenCalled();
    const { result } = await run(['cashier-small-sale'], { mode: 'signoff', screenshots: 'none' });
    expect(result.options.screenshots).toBe('all');
    expect(result.options.evidence).toBe('full');
  });
});

describe('events', () => {
  it('emits run, shift and step events in order, to read-only listeners', async () => {
    const bus = new RunEventBus();
    const seen: string[] = [];
    bus.source.on('run:start', () => seen.push('run:start'));
    bus.source.on('shift:start', () => seen.push('shift:start'));
    bus.source.on('step:start', (e) => seen.push(`start ${e.stepId}`));
    bus.source.on('step:end', (e) => seen.push(`end ${e.stepId}`));
    bus.source.on('step:result', (e) => seen.push(`result ${e.stepId} ${e.status}`));
    bus.source.on('shift:end', (e) => seen.push(`shift:end ${e.status}`));
    bus.source.on('run:end', (e) => seen.push(`run:end ${e.status}`));
    await run(['cashier-small-sale'], { events: bus });
    expect(seen.slice(0, 5)).toEqual([
      'run:start',
      'shift:start',
      'start open-login',
      'end open-login',
      'result open-login passed',
    ]);
    expect(seen.at(-2)).toBe('shift:end passed');
    expect(seen.at(-1)).toBe('run:end passed');
  });
});

describe('--verify', () => {
  it('gives identical step results across repeated Runs', async () => {
    const outDir = await tempDir();
    const v = await verifyRuns(
      {
        projectDir: DEMO_SPEC,
        scripts: ['cashier-bulk-sale', 'cashier-small-sale'],
        baseUrl: demo.url,
        outDir,
      },
      3,
    );
    expect(v.runs).toHaveLength(3);
    expect(new Set(v.runs.map((r) => r.runId)).size).toBe(3);
    expect(v.differences).toEqual([]);
    expect(v.stable).toBe(true);
    expect(v.baseline.status).toBe('failed');
  });
});
