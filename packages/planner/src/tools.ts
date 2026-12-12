import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CitationContext,
  checkDayCitations,
  defineTool,
  fail,
  lineDiff,
  loadProject,
  ok,
  recordingCheckIds,
  type ToolContext,
} from '@shakedown-dev/core';
import {
  describeRolePack,
  getRolePack,
  loadRolePacks,
  rolePackRuleIds,
} from '@shakedown-dev/rolepacks';
import {
  type Brief,
  Day,
  expectationState,
  Id,
  PRODUCT,
  type ProductMap,
  parseSpec,
  Role,
  stripReview,
} from '@shakedown-dev/spec';
import {
  buildTestIndex,
  type Candidate,
  candidatesForRoute,
  resolveRouteRef,
  type TestIndex,
} from '@shakedown-dev/testlinks';
import { parse, stringify } from 'yaml';
import { z } from 'zod';

export const PRODUCT_MAP_FILE = 'product-map.yaml';

export async function loadProductMap(ctx: ToolContext): Promise<ProductMap> {
  const text = await readFile(join(ctx.specDir, PRODUCT_MAP_FILE), 'utf8').catch(() => undefined);
  if (text === undefined)
    throw new Error('No Product Map yet: run the discover task first (next_task).');
  const r = parseSpec(text, PRODUCT_MAP_FILE);
  if (!r.ok || r.document.kind !== 'ProductMap')
    throw new Error(
      `${PRODUCT.specDir}/${PRODUCT_MAP_FILE} is invalid: ${r.issues.map((i) => i.message).join('; ')}`,
    );
  return r.document.value;
}

/** The test index for the session (cached). */
async function testIndex(ctx: ToolContext, map: ProductMap): Promise<TestIndex> {
  const key = `testIndex:${map.tests.length}:${map.routes.length}`;
  return ctx.service(key, () => {
    const handlers = [
      ...new Set(
        map.routes.map((r) => r.source?.split(':')[0]).filter((f): f is string => Boolean(f)),
      ),
    ];
    return buildTestIndex(ctx.repoRoot, map.tests, handlers);
  });
}

/** t1..tN: short ids for the Product Map's tests, so submissions stay short. */
function testIds(map: ProductMap): Map<string, string> {
  return new Map(map.tests.map((t, i) => [`t${i + 1}`, t.ref]));
}

async function existingDays(ctx: ToolContext): Promise<Day[]> {
  const dir = join(ctx.specDir, 'days');
  const files = await readdir(dir).catch(() => [] as string[]);
  const out: Day[] = [];
  for (const f of files.filter((x) => /\.ya?ml$/.test(x)).sort()) {
    const r = parseSpec(await readFile(join(dir, f), 'utf8'), f);
    if (r.ok && r.document.kind === 'Day') out.push(r.document.value);
  }
  return out;
}

function packHints(map: ProductMap, roleId: string, roleName: string | undefined): string[] {
  const out: string[] = [];
  const name = (roleName ?? roleId).toLowerCase();
  for (const chosen of map.rolePacks) {
    const pack = getRolePack(chosen.id);
    if (!pack) continue;
    const match = pack.roles.find(
      (r) =>
        r.id === roleId ||
        r.name.toLowerCase() === name ||
        r.aliases.some((a) => a.toLowerCase() === name),
    );
    if (!match) continue;
    out.push(
      `pack ${pack.id}, role ${match.id}: goals: ${match.goals.join('; ')}. habits: ${match.habits.join('; ')}`,
    );
    for (const d of pack.days.filter((x) => x.role === match.id))
      out.push(
        `  ${d.variant}: ${d.title}. ${d.story}${d.edges.length ? ` Edges: ${d.edges.join('; ')}.` : ''}`,
      );
  }
  return out;
}

export const planContextTool = defineTool({
  name: 'plan_context',
  title: 'Context for planning one Role',
  description:
    "Everything needed to plan a Role's Days, compactly: its features and routes, the existing tests that could cover each route (t-ids, static candidates), role-pack hints and the Days that already exist.",
  phase: 'plan',
  readOnly: true,
  input: z.strictObject({ role: Id }),
  async run(input, ctx) {
    const map = await loadProductMap(ctx);
    const role = map.roles.find((r) => r.id === input.role);
    if (!role)
      return fail(`Unknown role "${input.role}". Roles: ${map.roles.map((r) => r.id).join(', ')}`);
    const index = await testIndex(ctx, map);
    const ids = new Map([...testIds(map)].map(([id, ref]) => [ref, id]));
    const features = map.features.filter((f) => f.roles.includes(role.id));
    const paths = new Set(features.flatMap((f) => f.routes));
    const routes = map.routes.filter((r) => r.roles.includes(role.id) || paths.has(r.path));
    const used = new Set<string>();
    const lines = [
      `role ${role.id}${role.name ? ` "${role.name}"` : ''} (${role.provenance}${role.source ? `, ${role.source}` : ''})${role.permissions.length ? ` permissions: ${role.permissions.join(', ')}` : ''}`,
      `app: ${map.app.description ?? map.app.name}`,
      '',
      'features:',
      ...features.map((f) => `  ${f.id}: ${f.name}  ${f.routes.join(', ')}`),
      '',
      'routes (and static test candidates):',
    ];
    for (const r of routes) {
      const c = candidatesForRoute(index, r);
      for (const x of c) used.add(x.ref);
      lines.push(
        `  ${r.method ? `${r.method} ` : ''}${r.path}${c.length ? `  tests: ${c.map((x) => ids.get(x.ref)).join(' ')}` : '  (no tests)'}`,
      );
    }
    lines.push('', 'tests:');
    for (const ref of [...used].sort(
      (a, b) => Number(ids.get(a)?.slice(1)) - Number(ids.get(b)?.slice(1)),
    )) {
      const t = map.tests.find((x) => x.ref === ref);
      lines.push(`  ${ids.get(ref)} ${t?.kind[0]} ${ref}`);
    }
    lines.push(`  (other existing tests may be linked as ai: ${map.tests.length} in total)`);
    const hints = packHints(map, role.id, role.name);
    if (hints.length) lines.push('', 'role-pack hints:', ...hints.map((h) => `  ${h}`));
    const recs = [...(await loadProject(ctx.specDir)).recordings.values()]
      .map((r) => r.recording)
      .filter((r) => r.role === role.id);
    if (recs.length)
      lines.push(
        '',
        `recordings of ${role.id} (real use; read with get_recording): ${recs.map((r) => `${r.id} (${r.steps.length} steps, ${r.checks.length} checks)`).join(', ')}`,
      );
    const days = (await existingDays(ctx)).filter((d) => d.roles.includes(role.id));
    lines.push(
      '',
      `existing Days for ${role.id}: ${days.map((d) => `${d.id} (${d.variant ?? '?'}, ${d.status})`).join(', ') || 'none'}`,
    );
    return ok(lines.join('\n'));
  },
});

export const getRolePackTool = defineTool({
  name: 'get_role_pack',
  title: 'Read a role pack',
  description:
    "A pack's roles, typical normal and busy Days with edge cases, collisions and business rules.",
  phase: 'plan',
  readOnly: true,
  input: z.strictObject({ id: Id }),
  async run(input) {
    const pack = getRolePack(input.id);
    if (!pack)
      return fail(
        `Unknown pack. Known: ${loadRolePacks()
          .map((p) => p.id)
          .join(', ')}`,
      );
    return ok(describeRolePack(pack, 'full'));
  },
});

const LinkIn = z.strictObject({
  ref: z.string().min(1),
  source: z.enum(['static', 'ai']).default('static'),
  confidence: z.number().min(0).max(1).optional(),
});
const ExpectationIn = z.strictObject({
  id: Id,
  says: z.string().min(1),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  /** test refs may be t-ids from plan_context. */
  source: z
    .strictObject({ kind: z.enum(['code', 'test', 'docs', 'rolepack']), ref: z.string().min(1) })
    .optional(),
});
const DaySubmission = z.strictObject({
  kind: z.literal('Day').default('Day'),
  version: z.literal(1).default(1),
  id: Id,
  title: z.string().min(1),
  description: z.string().optional(),
  variant: z.enum(['normal', 'busy']),
  roles: z.array(Id).length(1, 'single-role Days only for now (multi-user Days come later)'),
  steps: z
    .array(
      z.strictObject({
        id: Id,
        role: Id.optional(),
        description: z.string().min(1),
        routes: z.array(z.string().min(1)).default([]),
        testLinks: z.array(LinkIn).default([]),
        expectations: z.array(ExpectationIn).default([]),
      }),
    )
    .min(1),
});

export interface DayCheck {
  day: Day;
  downgraded: string[];
  gaps: string[];
}

/** Validates a submitted Day against the Product Map and the static candidates. */
export async function checkDaySubmission(
  raw: unknown,
  map: ProductMap,
  index: TestIndex,
  citations?: CitationContext,
): Promise<{ ok: true; value: DayCheck } | { ok: false; problems: string[] }> {
  const sub = DaySubmission.safeParse(raw);
  if (!sub.success)
    return {
      ok: false,
      problems: sub.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    };
  const d = sub.data;
  const problems: string[] = [];
  const role = d.roles[0] as string;
  if (!map.roles.some((r) => r.id === role))
    problems.push(`roles: "${role}" is not a role in the Product Map`);
  const ids = testIds(map);
  const downgraded: string[] = [];
  const steps = d.steps.map((s, i) => {
    if (s.role && s.role !== role) problems.push(`steps.${i}.role: must be ${role}`);
    const known = s.routes.flatMap((r) => {
      const found = resolveRouteRef(r, map.routes);
      if (!found.length)
        problems.push(`steps.${i}.routes: "${r}" is not a route in the Product Map`);
      return found;
    });
    const candidates = new Map<string, Candidate>();
    for (const r of known) for (const c of candidatesForRoute(index, r)) candidates.set(c.ref, c);
    const testLinks = s.testLinks.map((l, j) => {
      const ref = ids.get(l.ref) ?? l.ref;
      const test = map.tests.find((t) => t.ref === ref);
      if (!test) {
        problems.push(
          `steps.${i}.testLinks.${j}: "${l.ref}" is not an existing test (use a t-id from plan_context)`,
        );
        return undefined;
      }
      let source = l.source;
      if (source === 'static' && !candidates.has(ref)) {
        source = 'ai';
        downgraded.push(`${s.id}: ${ref}`);
      }
      return {
        kind: test.kind,
        ref,
        source,
        confidence: l.confidence ?? (source === 'static' ? 0.8 : 0.5),
      };
    });
    const expectations = s.expectations.map((e) =>
      e.source?.kind === 'test'
        ? { ...e, source: { kind: 'test' as const, ref: ids.get(e.source.ref) ?? e.source.ref } }
        : e,
    );
    return {
      id: s.id,
      role,
      description: s.description,
      routes: s.routes,
      testLinks: testLinks.filter((x): x is NonNullable<typeof x> => Boolean(x)),
      expectations,
    };
  });
  if (problems.length) return { ok: false, problems };
  const parsed = Day.safeParse({ ...d, steps, status: 'draft', timeline: [] });
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  if (citations) {
    const bad = await checkDayCitations(parsed.data, citations);
    if (bad.length) return { ok: false, problems: bad };
  }
  return {
    ok: true,
    value: {
      day: parsed.data,
      downgraded,
      gaps: steps.filter((s) => s.testLinks.length === 0).map((s) => s.id),
    },
  };
}

async function ensureRoleFile(ctx: ToolContext, map: ProductMap, roleId: string): Promise<boolean> {
  const dir = join(ctx.specDir, 'roles');
  const file = join(dir, `${roleId}.yaml`);
  if (
    await readFile(file).then(
      () => true,
      () => false,
    )
  )
    return false;
  const r = map.roles.find((x) => x.id === roleId);
  const role = Role.parse({
    kind: 'Role',
    version: 1,
    id: roleId,
    name: r?.name ?? roleId,
    permissions: r?.permissions ?? [],
  });
  await mkdir(dir, { recursive: true });
  await writeFile(
    file,
    `# Role, written from the Product Map. Review it like code.\n${stringify(role)}`,
  );
  return true;
}

export const submitDayTool = defineTool({
  name: 'submit_day',
  title: 'Submit a Day',
  description: `Validates a single-role Day (YAML) against the Product Map: routes must exist, test links must be existing tests (t-ids ok); a static link that is not a candidate for the step's routes becomes ai. Saves ${PRODUCT.specDir}/days/<id>.yaml as a draft and reports gaps and the diff.`,
  phase: 'plan',
  input: z.strictObject({ yaml: z.string().min(1) }),
  async run(input, ctx) {
    let raw: unknown;
    try {
      raw = parse(input.yaml);
    } catch (e) {
      return fail(`Not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    const map = await loadProductMap(ctx);
    // Drafts only: whatever the submission says, a human approves (and confirms) later.
    const checked = await checkDaySubmission(stripReview(raw), map, await testIndex(ctx, map), {
      repoRoot: ctx.repoRoot,
      rolepackRules: rolePackRuleIds(),
      recordingChecks: recordingCheckIds(await loadProject(ctx.specDir)),
    });
    if (!checked.ok)
      return fail(
        `Fix these and submit again:\n${checked.problems.map((p) => `  - ${p}`).join('\n')}`,
      );
    const { day, downgraded, gaps } = checked.value;
    const dir = join(ctx.specDir, 'days');
    const file = join(dir, `${day.id}.yaml`);
    const header = '# Day, written by the Planner. status: draft until a human approves it.\n';
    const text = header + stringify(day, { lineWidth: 0 });
    const before = await readFile(file, 'utf8').catch(() => undefined);
    await mkdir(dir, { recursive: true });
    await writeFile(file, text);
    const createdRole = await ensureRoleFile(ctx, map, day.roles[0] as string);
    const links = day.steps.flatMap((s) => s.testLinks);
    const lines = [
      `Saved ${PRODUCT.specDir}/days/${day.id}.yaml (draft, ${day.steps.length} steps).`,
      `test links: ${links.filter((l) => l.source === 'static').length} static, ${links.filter((l) => l.source === 'ai').length} ai; gaps: ${gaps.join(', ') || 'none'}`,
    ];
    const exps = day.steps.flatMap((s) => s.expectations);
    const open = exps.filter((e) => expectationState(e) === 'unconfirmed');
    lines.push(
      `expectations: ${exps.length - open.length} cited, ${open.length} unconfirmed${open.length ? ` (${open.map((e) => e.id).join(', ')}: a failing check on these is "Needs a look", not a Finding, until a human confirms them)` : ''}`,
    );
    if (!exps.length)
      lines.push(
        'No expectations: add what must be true after each step, with a source, so checks can be trusted.',
      );
    if (createdRole) lines.push(`Created ${PRODUCT.specDir}/roles/${day.roles[0]}.yaml.`);
    if (downgraded.length)
      lines.push(
        `Marked ai (not a static candidate for the step's routes): ${downgraded.join('; ')}`,
      );
    if (before !== undefined) lines.push('', 'changes:', lineDiff(before, text));
    return ok(lines.join('\n'));
  },
});

export const PLANNER_TOOLS = [planContextTool, getRolePackTool, submitDayTool];

export const PLAN_BRIEF: Brief = {
  id: 'plan',
  version: '1.2.0',
  title: 'Plan the Days',
  goal: 'Write realistic Days for each Role in the Product Map: one normal day and one busy day, each a short list of user intents, linked to the existing tests that already cover them. Steps without links are coverage gaps, which is useful information.',
  inputs: [
    {
      name: 'recordings',
      description:
        'Recordings of a person using the app (worked examples). Follow their flows; their CHECK values are confirmed.',
    },
  ],
  steps: [
    "For each role that appears in the Product Map's features, call `plan_context` with that role.",
    'If there are recordings (given below, or listed by `plan_context`; read them with `get_recording`), they are how this Role really uses the app: build the Days on their flows. A CHECK value may be cited as `source: { kind: recording, ref: <recording id>#<check id> }`. Observed values are not expectations.',
    'Write a normal Day (routine use) and a busy Day (volume, boundaries and edge cases from the role-pack hints and from limits you see in the code: thresholds, last item, permissions, invalid input).',
    'Each step is one user intent, written so a person could do it: concrete inputs and the expected outcome. Derive expected values from the business rules in the code (e.g. price x quantity minus a discount), never from what the screen happens to show.',
    'For each step list the `routes` it uses and the `testLinks` from the candidates that exercise the same behaviour (not just the same route). Use the t-ids. Add a test that is not a candidate only as `source: ai`. Leave links empty when nothing covers the step.',
    'For each step list `expectations`: what must be true afterwards (`says`), the exact `value` when there is one, and the `source` you took it from: `code` (`path:line` of the rule, e.g. the discount or threshold), `test` (a t-id or `path#name` of a test asserting it), `docs` (`path:line` or `path#heading`) or `rolepack` (`pack-id/rule-id`). Read the code with `read_file` to find the line. The submission is refused if a source points at nothing.',
    'If you cannot find a source, leave `source` out: the expectation is then unconfirmed, and a failing check on it is reported as "Needs a look" for a human, not as a Finding. Never invent a source.',
    'Submit each Day with `submit_day`; fix any problems it reports. Then call `next_task`.',
  ],
  rules: [
    'One role per Day for now. Ids are lower-case with dashes.',
    'Never set status, approval or confirmation fields: approving and confirming are for humans.',
    'Every expected value either cites a real source or is left unconfirmed.',
    'Only routes and tests that exist in the Product Map.',
    'Keep Days short: 4 to 10 steps.',
  ],
  tools: ['plan_context', 'get_role_pack', 'read_file', 'submit_day'],
  output: {
    kind: 'Day',
    submitWith: 'submit_day',
    example: `
id: member-busy
title: A member books the last seat
variant: busy
roles: [member]
steps:
  - id: sign-in
    description: Signs in with the seeded member account.
    routes: [POST /login]
    testLinks: [{ ref: t2 }]
  - id: book-last-seat
    description: Books the class that has exactly one seat left; the booking is confirmed and the class shows 0 seats.
    routes: [POST /bookings]
    testLinks: []
    expectations:
      - id: seats-zero
        says: The class shows 0 seats left after the last booking
        value: "0"
        source: { kind: code, ref: "src/bookings.ts:41" }
      - id: booking-confirmed
        says: The booking shows as confirmed
        value: confirmed
`,
  },
};
