import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  anchorCitation,
  type CitationContext,
  checkCitation,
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
  CROWD_DEFAULT_MAX,
  CROWD_HARD_MAX,
  Day,
  expectationState,
  Id,
  Invariant,
  invariantState,
  PRODUCT,
  type ProductMap,
  parseSpec,
  Role,
  stripReview,
  TimelineEntry,
} from '@shakedown-dev/spec';
import {
  buildTestIndex,
  type Candidate,
  candidatesForRoute,
  resolveRouteRef,
  type TestIndex,
} from '@shakedown-dev/testlinks';
import { parse, parseDocument, stringify } from 'yaml';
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

/** A pack role's id in this app's Product Map (by id, name or alias), if it exists. */
function appRole(
  map: ProductMap,
  packRole: { id: string; name: string; aliases: string[] },
): string | undefined {
  // An exact id wins over a name or alias match ("page admin" is not the moderator).
  const exact = map.roles.find((r) => r.id.toLowerCase() === packRole.id.toLowerCase());
  if (exact) return exact.id;
  const names = [packRole.name, ...packRole.aliases].map((n) => n.toLowerCase());
  return map.roles.find(
    (r) => names.includes(r.id.toLowerCase()) || (r.name && names.includes(r.name.toLowerCase())),
  )?.id;
}

/**
 * Collisions and business rules from the chosen role packs whose Roles this app has (D52): what
 * multi-user Days to write and which invariants to propose, with the rule ids to cite.
 */
export function collisionHints(map: ProductMap, roleId?: string): string[] {
  const out: string[] = [];
  for (const chosen of map.rolePacks) {
    const pack = getRolePack(chosen.id);
    if (!pack) continue;
    for (const c of pack.collisions) {
      const roles = c.roles.map((r) => {
        const pr = pack.roles.find((x) => x.id === r);
        return pr ? appRole(map, pr) : undefined;
      });
      if (roles.some((r) => !r)) continue;
      if (roleId && !roles.includes(roleId)) continue;
      out.push(`collision (${pack.id}): ${c.title} [${roles.join(' + ')}]: ${c.story}`);
    }
    for (const r of pack.rules)
      out.push(`rule ${pack.id}/${r.id}: ${r.description} (check: ${r.check})`);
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
    const collisions = collisionHints(map, role.id);
    if (collisions.length)
      lines.push(
        '',
        'multi-user (write a Day with every Role involved, a timeline, and the invariants it may break):',
        ...collisions.map((h) => `  ${h}`),
      );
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
    .strictObject({
      kind: z.enum(['code', 'test', 'docs', 'rolepack', 'recording']),
      ref: z.string().min(1),
    })
    .optional(),
});
const DaySubmission = z.strictObject({
  kind: z.literal('Day').default('Day'),
  version: z.literal(1).default(1),
  id: Id,
  title: z.string().min(1),
  description: z.string().optional(),
  variant: z.enum(['normal', 'busy']),
  /** One Role, or several for a multi-user Day (D51), ordered by who leads. */
  roles: z.array(Id).min(1),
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
  /** Multi-user Days: who waits for whom (D26). */
  timeline: z.array(TimelineEntry).default([]),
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
  const multi = d.roles.length > 1;
  d.roles.forEach((r, i) => {
    if (!map.roles.some((x) => x.id === r))
      problems.push(`roles.${i}: "${r}" is not a role in the Product Map`);
  });
  if (new Set(d.roles).size !== d.roles.length) problems.push('roles: list each Role once');
  if (!multi && d.timeline.length) problems.push('timeline: only for Days with several roles');
  if (multi && !d.timeline.length)
    problems.push('timeline: a multi-user Day orders its Roles with at least one sync point');
  const ids = testIds(map);
  const downgraded: string[] = [];
  const steps = d.steps.map((s, i) => {
    if (multi && !s.role)
      problems.push(`steps.${i}.role: say which Role does it (${d.roles.join(', ')})`);
    else if (s.role && !d.roles.includes(s.role))
      problems.push(`steps.${i}.role: must be one of ${d.roles.join(', ')}`);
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
      role: s.role ?? role,
      description: s.description,
      routes: s.routes,
      testLinks: testLinks.filter((x): x is NonNullable<typeof x> => Boolean(x)),
      expectations,
    };
  });
  // Sync points must name a step of the Role that reaches them and of the Roles they unblock.
  const stepRole = new Map(steps.map((x) => [x.id, x.role]));
  const names = new Set<string>();
  d.timeline.forEach((t, i) => {
    if (names.has(t.name)) problems.push(`timeline.${i}.name: duplicate sync point "${t.name}"`);
    names.add(t.name);
    if (stepRole.get(t.after) !== t.by)
      problems.push(`timeline.${i}.after: "${t.after}" is not a step of Role "${t.by}"`);
    t.unblocks.forEach((u, j) => {
      if (stepRole.get(u.before) !== u.role)
        problems.push(
          `timeline.${i}.unblocks.${j}.before: "${u.before}" is not a step of Role "${u.role}"`,
        );
      if (u.role === t.by)
        problems.push(`timeline.${i}.unblocks.${j}: a Role can't wait for itself`);
    });
  });
  if (multi) {
    const acting = new Set(steps.map((x) => x.role));
    for (const r of d.roles) if (!acting.has(r)) problems.push(`roles: "${r}" has no step`);
  }
  if (problems.length) return { ok: false, problems };
  const parsed = Day.safeParse({ ...d, steps, status: 'draft' });
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  if (citations) {
    const bad = await checkDayCitations(parsed.data, citations);
    if (bad.length) return { ok: false, problems: bad };
    // Anchor every line citation to the text it cites, so a reformat can't break it (D57).
    for (const step of parsed.data.steps)
      for (const e of step.expectations)
        if (e.source) e.source = await anchorCitation(e.source, citations);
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
    const created: string[] = [];
    for (const r of day.roles) if (await ensureRoleFile(ctx, map, r)) created.push(r);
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
    for (const r of created) lines.push(`Created ${PRODUCT.specDir}/roles/${r}.yaml.`);
    if (day.roles.length > 1)
      lines.push(
        `Multi-user Day: ${day.roles.length} Roles, ${day.timeline.length} sync point(s). Compile one Script per Role (compile_context { day: ${day.id}, role }). Add the invariants the collision may break with submit_invariant.`,
      );
    if (downgraded.length)
      lines.push(
        `Marked ai (not a static candidate for the step's routes): ${downgraded.join('; ')}`,
      );
    if (before !== undefined) lines.push('', 'changes:', lineDiff(before, text));
    return ok(lines.join('\n'));
  },
});

const PROBE_PATH = /^\/[A-Za-z0-9_\-/.]*$/;

export const submitInvariantTool = defineTool({
  name: 'submit_invariant',
  title: 'Submit an invariant',
  description: `Validates a business rule checked during multi-user Runs (YAML: id, description, probe, assert, checkpoints, source) and saves ${PRODUCT.specDir}/invariants/<id>.yaml. An invariant with no source is unconfirmed: its failure is "Needs a look" until a human confirms it.`,
  phase: 'plan',
  input: z.strictObject({ yaml: z.string().min(1) }),
  async run(input, ctx) {
    let raw: unknown;
    try {
      raw = parse(input.yaml);
    } catch (e) {
      return fail(`Not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    const r = Invariant.safeParse({
      kind: 'Invariant',
      version: 1,
      ...(stripReview(raw) as object),
    });
    if (!r.success)
      return fail(
        `Fix these and submit again:\n${r.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')}`,
      );
    const inv = r.data;
    // Never a human's confirmation from an agent (D39, D50).
    delete (inv as { confirmedBy?: string }).confirmedBy;
    delete (inv as { confirmedAt?: string }).confirmedAt;
    const problems: string[] = [];
    if (inv.probe.type === 'http') {
      if (!PROBE_PATH.test(inv.probe.path)) problems.push('probe.path: a plain path on the app');
      const map = await loadProductMap(ctx);
      const known = resolveRouteRef(`GET ${inv.probe.path}`, map.routes);
      if (inv.probe.method === 'GET' && !known.length)
        problems.push(
          `probe.path: GET ${inv.probe.path} is not a route in the Product Map (probe an endpoint the app has)`,
        );
    }
    if (inv.source) {
      const project = await loadProject(ctx.specDir);
      const bad = await checkCitation(inv.source, {
        repoRoot: ctx.repoRoot,
        rolepackRules: rolePackRuleIds(),
        recordingChecks: recordingCheckIds(project),
      });
      if (bad) problems.push(`source: ${bad}`);
      else
        inv.source = await anchorCitation(inv.source, {
          repoRoot: ctx.repoRoot,
          rolepackRules: rolePackRuleIds(),
        });
    }
    if (problems.length)
      return fail(`Fix these and submit again:\n${problems.map((x) => `  - ${x}`).join('\n')}`);
    const dir = join(ctx.specDir, 'invariants');
    const file = join(dir, `${inv.id}.yaml`);
    const before = await readFile(file, 'utf8').catch(() => undefined);
    const text = `# Invariant, written by the Planner. Uncited rules are "Needs a look" until a human confirms them.\n${stringify(inv, { lineWidth: 0 })}`;
    await mkdir(dir, { recursive: true });
    await writeFile(file, text);
    const state = invariantState(inv);
    const lines = [
      `Saved ${PRODUCT.specDir}/invariants/${inv.id}.yaml (${state}; checked at ${inv.checkpoints.join(', ')}).`,
    ];
    if (state === 'unconfirmed')
      lines.push(
        'No source: a failure is "Needs a look", not a Finding, until a human confirms the rule.',
      );
    if (before !== undefined) lines.push('changes:', lineDiff(before, text));
    return ok(lines.join('\n'));
  },
});

export const setCrowdTool = defineTool({
  name: 'set_crowd',
  title: 'Make a Role a crowd',
  description: `Turns a Role into a crowd (e.g. 50 followers): every Script of that Role runs once per member, on the same shift clock, with \${member.n} for per-member data. Writes count (and optional arrival spread) to ${PRODUCT.specDir}/roles/<role>.yaml. Small scale, not load testing.`,
  phase: 'plan',
  input: z.strictObject({
    role: Id,
    count: z.number().int().min(2).max(CROWD_HARD_MAX),
    spread: z
      .number()
      .int()
      .min(0)
      .max(10_000)
      .optional()
      .describe('arrive over this many turns (default count / 2)'),
  }),
  async run(input, ctx) {
    const map = await loadProductMap(ctx);
    if (!map.roles.some((r) => r.id === input.role))
      return fail(`"${input.role}" is not a role in the Product Map.`);
    const project = await loadProject(ctx.specDir);
    const max = project.config?.run.crowdMax ?? CROWD_DEFAULT_MAX;
    if (input.count > max)
      return fail(
        `A crowd of ${input.count} is above run.crowdMax (${max}). Crowds test concurrency logic at small scale, not load.`,
      );
    await ensureRoleFile(ctx, map, input.role);
    const file = join(ctx.specDir, 'roles', `${input.role}.yaml`);
    const doc = parseDocument(await readFile(file, 'utf8'));
    doc.set('count', input.count);
    if (input.spread !== undefined) doc.set('arrival', { spread: input.spread });
    else doc.delete('arrival');
    const checked = Role.safeParse(doc.toJS());
    if (!checked.success) return fail(checked.error.issues.map((i) => i.message).join('; '));
    await writeFile(file, doc.toString({ lineWidth: 0 }));
    return ok(
      `Role ${input.role} is a crowd of ${input.count} (arriving over ${input.spread ?? Math.floor(input.count / 2)} turns). Its Scripts run once per member: compile them with driver: http and request steps, and use \${member.n} where members differ (e.g. a seeded username).`,
    );
  },
});

export const PLANNER_TOOLS = [
  planContextTool,
  getRolePackTool,
  submitDayTool,
  submitInvariantTool,
  setCrowdTool,
];

export const PLAN_BRIEF: Brief = {
  id: 'plan',
  version: '1.3.0',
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
    'Multi-user Days: when `plan_context` lists collisions, write one Day per collision with every Role involved: put them all in `roles`, give every step its `role`, and order who does what at the same time with `timeline` sync points (`name`, `by` after step `after`, `unblocks` the Roles that wait before their step `before`). The collision must happen in the order the timeline says, e.g. the buyer has the item in the cart before the seller changes the price, and checks out after.',
    'For each multi-user Day, submit the invariants the collision may break with `submit_invariant`: a read-only endpoint the app already has as `probe` (a GET route from the Product Map), an `assert` (`every: { field, op, value }`, value may be `{ field: other }`), `checkpoints` (sync point names and `end`), and `source` (usually the role-pack rule listed, `rolepack` `pack-id/rule-id`). A rule with no source is reported as "Needs a look" until a human confirms it.',
    'Submit each Day with `submit_day`; fix any problems it reports. Then call `next_task`.',
  ],
  rules: [
    'Normal and busy Days have one role; multi-user Days have several, with a timeline. Ids are lower-case with dashes.',
    'Never set status, approval or confirmation fields: approving and confirming are for humans.',
    'Every expected value either cites a real source or is left unconfirmed.',
    'Only routes and tests that exist in the Product Map.',
    'Keep Days short: 4 to 10 steps.',
  ],
  tools: ['plan_context', 'get_role_pack', 'read_file', 'submit_day', 'submit_invariant'],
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
