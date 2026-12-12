import { PRODUCT } from '@shakedown-dev/core';
import type { RunResult } from './types.js';

const xml = (s: string | number) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strip characters XML can't hold
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const seconds = (ms: number) => (ms / 1000).toFixed(3);

/** JUnit XML: one testsuite per Shift, one testcase per step. */
export function toJUnit(run: RunResult): string {
  const totals = { tests: 0, failures: 0, skipped: 0, time: 0 };
  const suites = run.shifts.map((shift) => {
    const failures = shift.steps.filter((s) => s.status === 'failed' || s.status === 'stopped');
    // "Needs a look" is not a failure (D40): reported as skipped with the reason.
    const skipped = shift.steps.filter((s) => s.status === 'skipped' || s.status === 'needs-look');
    const time = shift.steps.reduce((t, s) => t + s.durationMs, 0);
    totals.tests += shift.steps.length;
    totals.failures += failures.length;
    totals.skipped += skipped.length;
    totals.time += time;
    const cases = shift.steps.map((step) => {
      const name = `${String(step.index + 1).padStart(2, '0')} ${step.id}`;
      const open = `    <testcase classname="${xml(shift.id)}" name="${xml(name)}" time="${seconds(step.durationMs)}"`;
      if (step.status === 'passed') return `${open}/>`;
      if (step.status === 'needs-look')
        return `${open}>\n      <skipped message="${xml(`Needs a look (unconfirmed expectation ${step.expectation ?? ''}): ${step.error ?? ''}`)}"/>\n    </testcase>`;
      if (step.status === 'skipped')
        return `${open}>\n      <skipped${step.note ? ` message="${xml(step.note)}"` : ''}/>\n    </testcase>`;
      const evidence = Object.values(step.evidence).filter(Boolean).join('\n');
      return `${open}>
      <failure message="${xml(step.error ?? step.status)}" type="${xml(step.failedCheck ?? step.status)}">${xml(step.error ?? '')}</failure>${evidence ? `\n      <system-out>${xml(`evidence:\n${evidence}`)}</system-out>` : ''}
    </testcase>`;
    });
    const label = run.options.mode === 'draft' ? '[draft] ' : '';
    return `  <testsuite name="${xml(label + shift.id)}" tests="${shift.steps.length}" failures="${failures.length}" skipped="${skipped.length}" time="${seconds(time)}">
    <properties>
      <property name="script" value="${xml(shift.script)}"/>
      <property name="scriptStatus" value="${xml(shift.scriptStatus)}"/>
      <property name="seed" value="${shift.seed}"/>
    </properties>
${cases.join('\n')}
  </testsuite>`;
  });
  const checks = run.invariants ?? [];
  if (checks.length) {
    const cases = checks.map((c) => {
      const open = `    <testcase classname="invariants" name="${xml(`${c.id} @ ${c.checkpoint} (${c.world})`)}" time="0"`;
      if (c.status === 'passed') return `${open}/>`;
      const msg =
        c.error ??
        c.violations
          .map(
            (v) =>
              `row ${v.index}: ${v.field} = ${JSON.stringify(v.actual)}, expected ${v.expected}`,
          )
          .join('; ');
      if (c.status === 'needs-look' || (c.status === 'error' && c.state === 'unconfirmed'))
        return `${open}>\n      <skipped message="${xml(`Needs a look (unconfirmed invariant): ${msg}`)}"/>\n    </testcase>`;
      return `${open}>\n      <failure message="${xml(msg)}" type="invariant">${xml(msg)}</failure>\n    </testcase>`;
    });
    const failed = checks.filter(
      (c) => c.status === 'failed' || (c.status === 'error' && c.state !== 'unconfirmed'),
    ).length;
    const skipped = checks.filter(
      (c) => c.status === 'needs-look' || (c.status === 'error' && c.state === 'unconfirmed'),
    ).length;
    totals.tests += checks.length;
    totals.failures += failed;
    totals.skipped += skipped;
    suites.push(`  <testsuite name="${xml(`${run.options.mode === 'draft' ? '[draft] ' : ''}invariants`)}" tests="${checks.length}" failures="${failed}" skipped="${skipped}" time="0">
${cases.join('\n')}
  </testsuite>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="${run.options.mode === 'draft' ? 'DRAFT ' : ''}${PRODUCT.slug} ${xml(run.runId)}" tests="${totals.tests}" failures="${totals.failures}" skipped="${totals.skipped}" time="${seconds(totals.time)}">
  <properties>
    <property name="mode" value="${run.options.mode}"/>
    <property name="allowUnapproved" value="${run.options.allowUnapproved}"/>
    <property name="screenshots" value="${run.options.screenshots}"/>
    <property name="evidence" value="${run.options.evidence}"/>
    <property name="toolVersion" value="${xml(run.toolVersion)}"/>
    <property name="needsLook" value="${(run.needsLook ?? []).length}"/>
  </properties>
${suites.join('\n')}
</testsuites>
`;
}
