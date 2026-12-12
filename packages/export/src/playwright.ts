import type { LoadedProject } from '@shakedown-dev/core';
import { CORE_VERSION } from '@shakedown-dev/core';
import type { Day, ProjectConfig, Script, ScriptStep, Target } from '@shakedown-dev/spec';
import { PRODUCT } from '@shakedown-dev/spec';

/**
 * Playwright export (S4). One `.spec.ts` per single-role Script, using only public Playwright
 * APIs, plus `shakedown.fixture.ts` (pinned context, state reset, fixed clock) and a minimal
 * `playwright.config.ts`. The output runs with plain `npx playwright test`; no Shakedown code
 * is needed at run time.
 *
 * Semantics match a single-role Run (D25): the app's state is reset once before each spec, and
 * a sync-point wait whose partner isn't present is skipped and noted as an annotation (D26).
 * Guardrails (target check, rate limit) are not part of the exported files: they belong to the
 * Shakedown runner. The files only target the Project's own baseUrl.
 */

export interface ExportedFile {
  /** Path relative to the output folder. */
  path: string;
  content: string;
}

export interface PlaywrightExportOptions {
  /** The command that regenerates the files, written into every header. */
  regenerate: string;
  /** Script ids to export. Default: every Script that isn't rejected. */
  scripts?: string[];
}

export interface PlaywrightExport {
  files: ExportedFile[];
  /** Scripts that were not exported, with the reason. */
  skipped: Array<{ script: string; reason: string }>;
}

const DATA_REF = /\$\{\s*data\.([A-Za-z0-9_.-]+)\s*\}/g;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const str = (s: string) => JSON.stringify(s);

function dataAccess(path: string): string {
  return `data${path
    .split('.')
    .map((k) => (IDENT.test(k) ? `.${k}` : `[${str(k)}]`))
    .join('')}`;
}

/** A Script value as a TS expression: a plain string, or a template literal reading `data`. */
export function valueExpr(text: string): string {
  if (!DATA_REF.test(text)) return str(text);
  DATA_REF.lastIndex = 0;
  let out = '';
  let last = 0;
  for (const m of text.matchAll(DATA_REF)) {
    out += escapeTemplate(text.slice(last, m.index));
    out += `\${${dataAccess(m[1] as string)}}`;
    last = (m.index ?? 0) + m[0].length;
  }
  out += escapeTemplate(text.slice(last));
  return `\`${out}\``;
}

function escapeTemplate(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

/** Locator for a target: data-testid first, then exact ARIA role + accessible name. */
export function locatorExpr(target: Target): string {
  if ('testid' in target) return `page.getByTestId(${str(target.testid)})`;
  return `page.getByRole(${str(target.role)}, { name: ${str(target.name)}, exact: true })`;
}

function stepBody(step: ScriptStep): string[] {
  switch (step.action) {
    case 'goto':
      return [`await page.goto(${valueExpr(step.url)}, { waitUntil: 'load' });`];
    case 'click':
      return [`await ${locatorExpr(step.target)}.click();`, `await page.waitForLoadState('load');`];
    case 'fill':
      return [`await ${locatorExpr(step.target)}.fill(${valueExpr(step.value)});`];
    case 'select':
      return [`await ${locatorExpr(step.target)}.selectOption(${valueExpr(step.value)});`];
    case 'waitFor':
      if (step.signal) {
        return [
          `// Sync point: in a multi-user Run this waits for another Role. Alone, it is skipped (D26).`,
          `test.info().annotations.push({ type: '${PRODUCT.slug}-sync', description: ${str(`skipped: waits for signal "${step.signal}", but no partner Shift is in this Run`)} });`,
        ];
      }
      return [
        `await ${locatorExpr(step.target as Target)}.waitFor({ state: ${str(step.state ?? 'visible')} });`,
      ];
    case 'signal':
      return [
        `// Sync point: in a multi-user Run this lets other Roles continue.`,
        `test.info().annotations.push({ type: '${PRODUCT.slug}-sync', description: ${str(`signal "${step.name}" reached; no other Shift in this Run waits for it`)} });`,
      ];
    case 'expect': {
      if (step.url !== undefined) {
        const withSearch = step.url.includes('?');
        return [
          `const expectedPath = ${valueExpr(step.url)};`,
          `await expect(page).toHaveURL((url) => ${withSearch ? 'url.pathname + url.search' : 'url.pathname'} === expectedPath);`,
        ];
      }
      const loc = locatorExpr(step.target as Target);
      if (step.visible !== undefined)
        return [`await expect(${loc}).${step.visible ? 'toBeVisible' : 'toBeHidden'}();`];
      if (step.text !== undefined)
        return [`await expect(${loc}).toHaveText(${valueExpr(step.text)});`];
      if (step.value !== undefined)
        return [`await expect(${loc}).toHaveValue(${valueExpr(step.value)});`];
      return [`await expect(${loc}).toHaveCount(${step.count});`];
    }
    case 'request':
      // Only http-driver Scripts have request steps, and those are not exported (see below).
      return [`// request ${step.method} ${step.path}: needs the http driver`];
  }
}

function header(lines: string[], regenerate: string): string {
  return [
    `// Generated by ${PRODUCT.name} ${CORE_VERSION}. Do not edit by hand.`,
    `// Regenerate with: ${regenerate}`,
    ...lines.map((l) => `// ${l}`),
    '',
  ].join('\n');
}

function specFile(
  script: Script,
  file: string,
  day: Day | undefined,
  config: ProjectConfig,
  regenerate: string,
): string {
  const data = { ...config.data, ...script.data };
  const usesData = script.steps.some((s) => JSON.stringify(s).includes('${'));
  const notes = [
    `Source: ${file} (status: ${script.status}${script.approvedBy ? `, approved by ${script.approvedBy}` : ''})`,
    `Role: ${script.role}${day ? `. Day: ${day.id} (${day.title})` : ''}`,
  ];
  if (day && day.roles.length > 1) {
    notes.push(
      `This is the ${script.role} part of a ${day.roles.length}-Role Day (${day.roles.join(', ')}).`,
      `Collisions between Roles are only tested by the multi-user Run: \`${PRODUCT.bin} run\`.`,
    );
  }
  const lines: string[] = [
    header(notes, regenerate),
    `import { expect, test } from './${PRODUCT.slug}.fixture';`,
    '',
  ];
  if (usesData) lines.push(`const data = ${JSON.stringify(data, null, 2)} as const;`, '');
  const title = script.title ?? script.id;
  lines.push(`test(${str(`${script.role}: ${title}`)}, async ({ page }) => {`);
  for (const step of script.steps) {
    const label = step.note ? `${step.id}: ${step.note}` : step.id;
    lines.push(`  await test.step(${str(label)}, async () => {`);
    for (const l of stepBody(step)) lines.push(`    ${l}`);
    lines.push('  });');
  }
  lines.push('});', '');
  return lines.join('\n');
}

function fixtureFile(config: ProjectConfig, regenerate: string): string {
  const reset =
    config.reset.type === 'http'
      ? `async ({ request }, use) => {
      const res = await request.fetch(${str(config.reset.path)}, { method: ${str(config.reset.method)} });
      if (!res.ok()) throw new Error(\`State reset failed: HTTP \${res.status()}\`);
      await use();
    }`
      : `async ({}, use) => {
      // The Project has no reset hook (reset: none).
      await use();
    }`;
  const clock = config.run.clock?.fixedTime;
  return [
    header(
      [
        `Shared setup for the exported specs: the same pinned browser settings as a ${PRODUCT.name} Run,`,
        'a state reset once before each spec (each spec is a single-role Run), and the fixed clock.',
      ],
      regenerate,
    ),
    `import { test as base, expect as baseExpect } from '@playwright/test';`,
    '',
    `export const BASE_URL = process.env.${PRODUCT.envPrefix}BASE_URL ?? ${str(config.baseUrl)};`,
    '',
    `export const test = base.extend<{ appReset: void }>({`,
    `  baseURL: BASE_URL,`,
    `  locale: 'en-US',`,
    `  timezoneId: 'UTC',`,
    `  viewport: { width: 1280, height: 800 },`,
    `  deviceScaleFactor: 1,`,
    `  colorScheme: 'light',`,
    `  reducedMotion: 'reduce',`,
    `  serviceWorkers: 'block',`,
    `  actionTimeout: ${config.run.actionTimeoutMs},`,
    `  userAgent: ${str(`${PRODUCT.name}/${CORE_VERSION} (+${PRODUCT.projectUrl})`)},`,
    `  appReset: [`,
    `    ${reset},`,
    `    { auto: true },`,
    `  ],`,
    ...(clock
      ? [
          `  page: async ({ page }, use) => {`,
          `    await page.clock.setFixedTime(new Date(${str(clock)}));`,
          `    await use(page);`,
          `  },`,
        ]
      : []),
    `});`,
    '',
    `export const expect = baseExpect.configure({ timeout: ${config.run.actionTimeoutMs} });`,
    '',
  ].join('\n');
}

function configFile(regenerate: string): string {
  return [
    header(
      [
        'Specs share one app, so they run one at a time: every spec resets the state first.',
        'Run with: npx playwright test -c <this folder>',
      ],
      regenerate,
    ),
    `import { defineConfig } from '@playwright/test';`,
    '',
    `export default defineConfig({`,
    `  testDir: '.',`,
    `  testMatch: '*.spec.ts',`,
    `  workers: 1,`,
    `  fullyParallel: false,`,
    `  retries: 0,`,
    `  use: { trace: 'retain-on-failure' },`,
    `});`,
    '',
  ].join('\n');
}

/** Builds the export in memory. Throws only on a missing Project file. */
export function exportPlaywright(
  project: LoadedProject,
  options: PlaywrightExportOptions,
): PlaywrightExport {
  const config = project.config;
  if (!config) throw new Error(`No Project file (kind: Project) found in ${project.root}.`);
  const skipped: PlaywrightExport['skipped'] = [];
  const files: ExportedFile[] = [];
  const ids = options.scripts?.length
    ? options.scripts
    : [...project.scripts.keys()].sort((a, b) => a.localeCompare(b));
  for (const id of ids) {
    const entry = project.scripts.get(id);
    if (!entry) {
      skipped.push({ script: id, reason: 'unknown Script' });
      continue;
    }
    const { script, file } = entry;
    if (script.status === 'rejected') {
      skipped.push({ script: id, reason: 'rejected by a reviewer' });
      continue;
    }
    if (script.driver !== 'web') {
      skipped.push({ script: id, reason: `driver "${script.driver}" has no Playwright export` });
      continue;
    }
    const day = script.day ? project.days.get(script.day) : undefined;
    files.push({
      path: `${script.id}.spec.ts`,
      content: specFile(script, file, day, config, options.regenerate),
    });
  }
  if (files.length) {
    files.push({
      path: `${PRODUCT.slug}.fixture.ts`,
      content: fixtureFile(config, options.regenerate),
    });
    files.push({ path: 'playwright.config.ts', content: configFile(options.regenerate) });
  }
  return { files, skipped };
}
