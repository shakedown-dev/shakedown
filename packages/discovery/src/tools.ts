import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  defineTool,
  fail,
  ok,
  redactSecretPatterns,
  safeRepoPath,
  type ToolContext,
} from '@shakedown-dev/core';
import { describeRolePack, loadRolePacks, suggestRolePacks } from '@shakedown-dev/rolepacks';
import { type Brief, PRODUCT, ProductMap } from '@shakedown-dev/spec';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import {
  mergeProductMap,
  ProductMapSubmission,
  staticProductMap,
  summarizeScan,
} from './product-map.js';
import { type ScanResult, scanRepo } from './scan.js';

export const PRODUCT_MAP_FILE = 'product-map.yaml';

async function appName(repoRoot: string): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      name?: string;
    };
    if (pkg.name) return pkg.name.replace(/^@[^/]+\//, '');
  } catch {
    // no package.json
  }
  return basename(repoRoot);
}

const scanFile = (ctx: ToolContext) => join(ctx.stateDir, 'scan.json');

async function loadScan(ctx: ToolContext): Promise<ScanResult | undefined> {
  try {
    return JSON.parse(await readFile(scanFile(ctx), 'utf8')) as ScanResult;
  } catch {
    return undefined;
  }
}

/** Formats zod issues as "path: message" lines, the same shape for every submit tool. */
export function issueLines(error: z.ZodError): string {
  return error.issues
    .slice(0, 20)
    .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
}

export const scanRepoTool = defineTool({
  name: 'scan_repo',
  title: 'Scan the repository',
  description:
    'Static analysis of the repo: routes with their role checks, roles, data model, existing tests and docs. Returns a compact summary; everything it finds is marked static in the Product Map.',
  phase: 'discovery',
  readOnly: false,
  input: z.strictObject({}),
  async run(_input, ctx) {
    const scan = await scanRepo(ctx.repoRoot);
    await mkdir(ctx.stateDir, { recursive: true });
    await writeFile(scanFile(ctx), JSON.stringify(scan));
    return ok(redactSecretPatterns(summarizeScan(scan)));
  },
});

export const readFileTool = defineTool({
  name: 'read_file',
  title: 'Read part of a file',
  description:
    'Reads up to 200 lines of a repo file, numbered and redacted. Secrets files (.env, keys, credentials) are refused. Prefer your own file access if you have it.',
  phase: 'discovery',
  readOnly: true,
  input: z.strictObject({
    path: z.string().min(1),
    from: z.number().int().min(1).default(1),
    to: z.number().int().min(1).optional(),
  }),
  async run(input, ctx) {
    let abs: string;
    try {
      abs = await safeRepoPath(ctx.repoRoot, input.path);
    } catch (e) {
      return fail((e as Error).message);
    }
    const text = await readFile(abs, 'utf8').catch(() => undefined);
    if (text === undefined) return fail(`Cannot read "${input.path}".`);
    const lines = text.split('\n');
    const to = Math.min(input.to ?? input.from + 199, input.from + 199, lines.length);
    const shown = lines
      .slice(input.from - 1, to)
      .map((l, i) => `${input.from + i}| ${l.slice(0, 400)}`)
      .join('\n');
    const more = to < lines.length ? `\n... ${lines.length - to} more lines (from: ${to + 1})` : '';
    return ok(redactSecretPatterns(shown) + more);
  },
});

export const submitProductMapTool = defineTool({
  name: 'submit_product_map',
  title: 'Submit the Product Map',
  description: `Validates your additions (description, features, role names, extra routes/roles/entities, role packs) as YAML, merges them with the static scan and saves ${PRODUCT.specDir}/product-map.yaml. Returns problems to fix if any.`,
  phase: 'discovery',
  input: z.strictObject({ yaml: z.string().min(1) }),
  async run(input, ctx) {
    const scan = await loadScan(ctx);
    if (!scan) return fail('Call scan_repo first: the Product Map builds on the static scan.');
    let raw: unknown;
    try {
      raw = parse(input.yaml);
    } catch (e) {
      return fail(`Not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    const sub = ProductMapSubmission.safeParse(raw);
    if (!sub.success) return fail(`Fix these and submit again:\n${issueLines(sub.error)}`);
    const base = staticProductMap(scan, await appName(ctx.repoRoot));
    const known = new Set([...base.roles.map((r) => r.id), ...sub.data.roles.map((r) => r.id)]);
    const unknownRoles = sub.data.features.flatMap((f) => f.roles.filter((r) => !known.has(r)));
    if (unknownRoles.length)
      return fail(
        `Features use roles that are neither found statically nor listed under roles: ${[...new Set(unknownRoles)].join(', ')}. Add them to roles (they will be marked ai) or fix the ids.`,
      );
    const packIds = new Set(loadRolePacks().map((p) => p.id));
    const unknownPacks = sub.data.rolePacks.filter((p) => !packIds.has(p.id)).map((p) => p.id);
    if (unknownPacks.length)
      return fail(
        `Unknown role packs: ${unknownPacks.join(', ')}. Known: ${[...packIds].join(', ')}.`,
      );
    const map = mergeProductMap(base, sub.data);
    const checked = ProductMap.safeParse(map);
    if (!checked.success) return fail(`The merged map is invalid:\n${issueLines(checked.error)}`);
    await mkdir(ctx.specDir, { recursive: true });
    const header = [
      `# Product Map, written by ${PRODUCT.name} Discovery. Review it like code.`,
      `# provenance: static = found in the code by ${PRODUCT.name} (with a source); ai = inferred, unconfirmed.`,
      '',
    ].join('\n');
    await writeFile(
      join(ctx.specDir, PRODUCT_MAP_FILE),
      header + stringify(checked.data, { lineWidth: 0 }),
    );
    const m = checked.data;
    const count = (xs: Array<{ provenance: string }>) =>
      `${xs.filter((x) => x.provenance === 'static').length} static + ${xs.filter((x) => x.provenance === 'ai').length} ai`;
    return ok(
      [
        `Saved ${PRODUCT.specDir}/${PRODUCT_MAP_FILE}.`,
        `roles: ${count(m.roles)}; routes: ${count(m.routes)}; entities: ${count(m.dataModel)}; features: ${m.features.length}; tests: ${m.tests.length}; role packs: ${m.rolePacks.map((p) => p.id).join(', ') || 'none'}`,
      ].join('\n'),
    );
  },
});

/** Signals for role-pack suggestions, from a scan. */
export function scanSignals(scan: ScanResult) {
  return {
    routes: scan.routes.map((r) => r.path),
    entities: scan.entities.map((e) => e.entity),
    roles: scan.roles.map((r) => r.id),
  };
}

export const listRolePacksTool = defineTool({
  name: 'list_role_packs',
  title: 'Suggest role packs',
  description:
    'Ranks the role packs (app types with typical Roles, Days, collisions and rules) by how well they match the scanned routes, entities and roles. Confirm the fitting ones in your Product Map submission.',
  phase: 'discovery',
  readOnly: true,
  input: z.strictObject({}),
  async run(_input, ctx) {
    const scan = await loadScan(ctx);
    if (!scan) return fail('Call scan_repo first.');
    const packs = loadRolePacks();
    const lines = suggestRolePacks(scanSignals(scan), packs).map((s) => {
      const pack = packs.find((p) => p.id === s.id);
      return `${s.confidence.toFixed(2)}  ${pack ? describeRolePack(pack) : s.id}${s.matched.length ? `\n      matched: ${s.matched.join(', ')}` : ''}`;
    });
    return ok(
      [
        'confidence  pack',
        ...lines,
        '',
        'None fits? Submit rolePacks: [] and describe the app in your own words.',
      ].join('\n'),
    );
  },
});

export const DISCOVERY_TOOLS = [
  scanRepoTool,
  readFileTool,
  listRolePacksTool,
  submitProductMapTool,
];

export const DISCOVER_BRIEF: Brief = {
  id: 'discover',
  version: '1.1.0',
  title: 'Discover the app',
  goal: `Write the Product Map: what this app does, for which kinds of users, through which routes and data. ${PRODUCT.name} found the static facts; you add what only reading and looking can tell.`,
  inputs: [],
  steps: [
    'Call `scan_repo`. It lists routes (with role checks), roles, the data model, existing tests and docs found by static analysis. These are kept automatically; do not repeat them.',
    'Read only what you need to understand the product: the README or docs, and a few route handlers. Use your own file access, or `read_file`.',
    'Optional, if unsure how users get in or what a screen does: `app_start`, then `screen_open` and `screen_look` on the start page.',
    'Describe the app in one or two sentences. Group routes into features named by user goal (e.g. "check out", "publish a post", "receive a delivery"), each with the roles that use it.',
    'Give each role a human name. Add roles the scan missed only if the code or UI shows them.',
    'Call `list_role_packs` and keep the packs that really fit (with your confidence); none is fine.',
    'Submit your additions with `submit_product_map` and fix any problems it reports.',
  ],
  rules: [
    'Domain-neutral: describe what this app does; do not assume an app type before reading the code.',
    'Never include secrets, real personal data or credentials.',
    'Only add routes, roles or entities you saw in the code or the running app; everything you add is marked ai (unconfirmed).',
    'Keep it short: features are user goals, not a copy of the route list.',
  ],
  tools: [
    'scan_repo',
    'read_file',
    'app_start',
    'screen_open',
    'screen_look',
    'list_role_packs',
    'submit_product_map',
  ],
  output: {
    kind: 'ProductMap',
    submitWith: 'submit_product_map',
    example: `
app:
  description: Members book classes; instructors manage their schedule; admins handle refunds.
features:
  - { id: book-class, name: Book a class, routes: [/classes, /bookings], roles: [member] }
  - { id: manage-schedule, name: Manage schedule, routes: [/schedule], roles: [instructor] }
roles:
  - { id: member, name: Member }
  - { id: instructor, name: Instructor }
rolePacks: []
`,
  },
};
