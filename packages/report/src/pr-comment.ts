import type { LoadedProject } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/core';
import type { TriageFile } from './advisory.js';
import { type AgentIssue, toAgentReport } from './agent.js';
import type { RunResult } from './types.js';

/** The hidden marker that finds the comment to update in place (D58). */
export const PR_COMMENT_MARKER = `<!-- ${PRODUCT.slug}:pr-comment -->`;

export interface PrCommentInput {
  run: RunResult;
  project?: LoadedProject;
  triage?: TriageFile;
  /**
   * Where each clip can be seen, by its path in the Run folder. `embed`: an image URL GitHub
   * shows inline (public repos). `link`: a page to open (private repos: the workflow artifact).
   * `raw`: the url text as is (a placeholder the CI publisher replaces).
   */
  clips?: Record<string, { url: string; mode: 'embed' | 'link' | 'raw' }>;
  /** The workflow run, and the evidence artifact. */
  runUrl?: string;
  artifactUrl?: string;
  sha?: string;
  /** The spec folder as the reader would type it. */
  specDir?: string;
  /** Lines the CI wrapper adds at the top (e.g. "baselines rebuilt from main"). */
  notes?: string[];
  /** Healing patches proposed as suggested changes in this PR (built-in mode). */
  suggested?: string[];
}

const SEVERITY_MARK: Record<string, string> = {
  'data-corruption': '🟥',
  'blocked-workflow': '🟧',
  'wrong-value': '🟨',
  friction: '🟦',
  cosmetic: '⬜',
};

/** Markdown-safe text for a table cell or an inline run of text. */
const md = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').replace(/</g, '&lt;');
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

function details(summary: string, body: string[], open = false): string[] {
  if (!body.length) return [];
  return [
    `<details${open ? ' open' : ''}><summary>${summary}</summary>`,
    '',
    ...body,
    '',
    '</details>',
  ];
}

/** True when every failure in the Run is a UI change (drift): healing, not a bug (D59). */
export function onlyUiChanged(run: RunResult): boolean {
  return (
    run.status === 'failed' &&
    run.findings.length > 0 &&
    run.findings.every((f) => f.kind === 'drift')
  );
}

/**
 * The one PR comment (D58): what ran and why, the result, Findings with severity, summary and
 * clip, UI changes with their healing path, Needs a look, and approval changes. Deterministic:
 * the same Run gives the same comment.
 */
export function prComment(input: PrCommentInput): string {
  const { run } = input;
  const specDir = input.specDir ?? PRODUCT.specDir;
  const report = toAgentReport(run, {
    ...(input.project ? { project: input.project } : {}),
    ...(input.triage ? { triage: input.triage } : {}),
    specDir,
    cwd: '/',
  });
  const findings = report.issues.filter((i) => i.kind === 'finding' && !i.drift);
  const drift = report.issues.filter((i) => i.drift);
  const looks = report.issues.filter((i) => i.kind === 'needs-look');
  const shifts = run.shifts.length;
  const passed = run.shifts.filter((s) => s.status === 'passed').length;
  const out: string[] = [PR_COMMENT_MARKER];

  const head =
    run.status === 'passed'
      ? `### ✅ ${PRODUCT.name}: all ${shifts} Shift${shifts === 1 ? '' : 's'} passed`
      : onlyUiChanged(run)
        ? `### 🔧 ${PRODUCT.name}: the UI changed, ${drift.length} Script step${drift.length === 1 ? '' : 's'} to heal`
        : `### ❌ ${PRODUCT.name}: ${findings.length} Finding${findings.length === 1 ? '' : 's'}`;
  out.push(head);
  const facts = [
    `${passed}/${shifts} Shifts passed`,
    looks.length ? `${looks.length} need a look` : undefined,
    `${run.options.mode} mode`,
    input.sha ? `commit ${code(input.sha.slice(0, 7))}` : undefined,
    input.runUrl ? `[workflow run](${input.runUrl})` : undefined,
  ].filter(Boolean);
  out.push(`<sub>${facts.join(' · ')}</sub>`, '');
  for (const n of input.notes ?? []) out.push(`> ${md(n)}`);
  if (run.options.mode === 'draft')
    out.push('> **Draft run:** unapproved Days and Scripts may have run. Not evidence for review.');
  if (run.options.allowUnapproved && run.options.unapprovedScripts.length)
    out.push(
      `> **Ran without approval** (\`--allow-unapproved\`): ${run.options.unapprovedScripts.map(code).join(', ')}`,
    );
  if (out.at(-1)?.startsWith('>')) out.push('');

  // What ran and why (D41).
  const sel = run.selection;
  if (sel) {
    const body: string[] = [];
    if (sel.all) {
      body.push('Everything ran: a change could affect any Day.');
      for (const u of sel.unsure) body.push(`- ${code(u.path)}: ${md(u.why)}`);
    } else {
      body.push('| Day | Why it ran |', '|---|---|');
      for (const d of sel.days)
        body.push(
          `| ${code(d.id)} | ${d.reasons.slice(0, 2).map(md).join('<br>')}${d.reasons.length > 2 ? ` (+${d.reasons.length - 2})` : ''} |`,
        );
      const days = new Set(sel.days.flatMap((d) => d.reasons));
      for (const s of sel.scripts) {
        const own = s.reasons.filter((r) => !days.has(r));
        if (own.length)
          body.push(`| ${code(s.id)} (Script) | ${own.slice(0, 2).map(md).join('<br>')} |`);
      }
    }
    if (sel.ignored.length)
      body.push(
        '',
        `Not affecting runs: ${sel.ignored.map((i) => `${code(i.path)} (${md(i.why)})`).join(', ')}`,
      );
    out.push(
      ...details(
        `<b>What ran and why</b>: ${sel.all ? 'everything' : `${sel.days.length} Day${sel.days.length === 1 ? '' : 's'}`} affected by this change (base ${code(sel.base)})`,
        body,
      ),
      '',
    );
  }

  const clipsFor = (i: AgentIssue): string[] => {
    const files = new Set<string>();
    const shift = run.shifts.find((s) => s.id === i.shift);
    if (shift?.clip) files.add(shift.clip);
    if (i.invariant) {
      const world = run.worlds?.find((w) => w.id === i.invariant?.world);
      for (const s of run.shifts)
        if (s.clip && (!world || world.shifts.includes(s.id))) files.add(s.clip);
    }
    const lines: string[] = [];
    for (const f of files) {
      const where = input.clips?.[f];
      const who = run.shifts.find((s) => s.clip === f)?.id ?? f;
      if (where?.mode === 'raw') lines.push(where.url);
      else if (where?.mode === 'embed')
        lines.push(`<img src="${where.url}" width="420" alt="last seconds of ${md(who)}">`);
      else if (where) lines.push(`🎞️ [clip: ${md(who)}](${where.url})`);
    }
    return lines;
  };

  if (findings.length) {
    out.push('#### Findings');
    for (const i of findings) {
      const sev = i.severity ?? '';
      const t = i.triage;
      const adjusted =
        t && t.severityAdjustment !== 0 && t.adjustedSeverity
          ? ` <sub>(triage suggests ${t.adjustedSeverity})</sub>`
          : '';
      out.push(
        `**${i.ref}** ${SEVERITY_MARK[sev] ?? ''} **${sev}**${adjusted} · ${md(i.summary)}`,
        '',
      );
      const clips = clipsFor(i);
      if (clips.length) out.push(clips.join(' '), '');
      const body: string[] = [];
      if (i.invariant?.firstBroken)
        body.push(`- First broke right after: ${md(i.invariant.firstBroken)}`);
      else if (i.invariant?.before?.length)
        body.push(`- Just before the check: ${i.invariant.before.map(md).join(' → ')}`);
      if (i.expectation)
        body.push(
          `- Expected because: ${md(i.expectation.says)} (${md(i.expectation.source ?? i.expectation.state)})`,
        );
      if (i.invariant)
        body.push(
          `- Rule: ${md(i.invariant.says)} (${md(i.invariant.source ?? i.invariant.state)})`,
        );
      if (i.likely.length) body.push(`- Look at: ${i.likely.map(md).join('; ')}`);
      body.push(`- Reproduce: ${code(i.repro)}`);
      if (i.invariant && !i.invariant.firstBroken && i.day)
        body.push(`- Exact step: ${code(`${PRODUCT.bin} run ${specDir} ${i.day} --bisect`)}`);
      if (t) {
        body.push(`- Triage (advisory, ${t.by}): ${md(t.explanation)}`);
        if (t.likelyCause) body.push(`  - Likely cause: ${md(t.likelyCause)}`);
        if (t.duplicateOf) body.push(`  - Same bug as ${t.duplicateOf}`);
      }
      out.push(...details('Details', body), '');
    }
  }

  if (drift.length) {
    out.push(
      '#### 🔧 UI changed (not a bug)',
      'These steps could not find their element, but the screen has one that looks the same (as if renamed or moved). The Script needs healing; the app may be fine. Steps after them were not checked.',
      '',
    );
    for (const i of drift) {
      out.push(`- ${md(i.summary)}`);
      out.push(
        `  - Heal it in your coding agent: ask it to heal the ${code(i.script)} Script (it calls ${code(`heal_script { script: ${i.script}, step: ${i.step} }`)} over MCP), then approve the patch.`,
      );
      const clips = clipsFor(i);
      if (clips.length) out.push('', `  ${clips.join(' ')}`, '');
      if (input.suggested?.includes(i.script))
        out.push("  - A suggested change with the healed Script is in this PR's review comments.");
    }
    out.push('');
  }

  if (looks.length) {
    const body = looks.map((i) =>
      i.invariant
        ? `- Rule ${code(i.invariant.id)}: ${md(i.summary)} Confirm it if it is right: ${code(`${PRODUCT.bin} confirm invariant:${i.invariant.id}`)}`
        : `- ${md(i.summary)} App right? Fix the Day. Day right? ${code(`${PRODUCT.bin} confirm ${i.day} ${i.expectation?.id}`)}`,
    );
    out.push(
      ...details(
        `<b>Needs a look (${looks.length})</b>: expected values nobody cited or confirmed. Not Findings; they don't fail the check.`,
        body,
        true,
      ),
      '',
    );
  }

  const changes = run.approvalChanges;
  if (changes?.changes.length) {
    const label = {
      approved: 'Approved',
      rejected: 'Rejected',
      unapproved: 'Back to draft',
      confirmed: 'Confirmed values',
    } as const;
    out.push(
      `#### Approval changes since ${code(changes.base)}`,
      'Check these in review: approvals made in the same PR as the code.',
      '',
    );
    for (const c of changes.changes)
      out.push(
        `- ${label[c.change]}: ${c.kind} ${code(c.id)}${c.items ? ` (${c.items.map(md).join(', ')})` : ''}${c.by ? ` by ${md(c.by)}` : ''} · ${code(c.file)}`,
      );
    out.push('');
  }

  const foot = [
    input.artifactUrl ? `[Evidence](${input.artifactUrl})` : undefined,
    `Run ${code(run.runId)}`,
    'severity from a fixed rubric; triage notes are advisory and never change pass/fail',
  ].filter(Boolean);
  out.push(`<sub>${foot.join(' · ')}</sub>`);
  return `${out.join('\n')}\n`;
}
