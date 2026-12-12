import { z } from 'zod';
import { checkApproval, Id, reviewFields, SpecVersion, TestLinks } from './common.js';

/**
 * Where an expected value comes from (docs/decisions.md D40):
 * - `code`: `path/to/file.ts:42` or `path:42-48`, a line in the app's code
 * - `test`: `path/to/test.ts#test name`, an existing test that asserts it
 * - `docs`: `docs/file.md:12` or `docs/file.md#heading`
 * - `rolepack`: `<pack id>/<rule id>`, a business rule from a role pack
 * - `recording`: `<recording id>#<check id>`, a value a person marked while recording (S11)
 * Validators check that the file, line, test, heading, rule or marked check exists.
 */
export const CitationKind = z.enum(['code', 'test', 'docs', 'rolepack', 'recording']);
export type CitationKind = z.infer<typeof CitationKind>;

const CITATION_REF: Record<CitationKind, { re: RegExp; shape: string }> = {
  code: { re: /^[^\s#:][^#:]*:\d+(-\d+)?$/, shape: 'path/to/file:line or path:line-line' },
  test: { re: /^[^\s#][^#]*#.+$/, shape: 'path/to/test-file#test name' },
  docs: { re: /^[^\s#:][^#:]*(:\d+(-\d+)?|#.+)$/, shape: 'path/to/doc.md:line or path#heading' },
  rolepack: { re: /^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*$/, shape: 'pack-id/rule-id' },
  recording: { re: /^[a-z0-9][a-z0-9_-]*#[a-z0-9][a-z0-9_-]*$/, shape: 'recording-id#check-id' },
};

export const Citation = z
  .strictObject({
    kind: CitationKind,
    ref: z.string().min(1),
    /**
     * The cited text itself (D57), for `path:line` citations. It anchors the citation to
     * content: when the lines move (a reformat, an edit above), the citation is found again by
     * its text and the line number is only a hint. Filled in by `submit_day` and
     * `validate --fix-citations`.
     */
    quote: z.string().min(1).max(400).optional(),
  })
  .superRefine((c, ctx) => {
    const want = CITATION_REF[c.kind];
    if (!want.re.test(c.ref))
      ctx.addIssue({ code: 'custom', path: ['ref'], message: `must look like ${want.shape}` });
    if (c.quote !== undefined && !/:\d+(-\d+)?$/.test(c.ref))
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'only a path:line citation can carry a quote',
      });
  });
export type Citation = z.infer<typeof Citation>;

/**
 * An expected outcome of a Day step. With a `source` it is cited; without one it is
 * `unconfirmed` until a human confirms it (`confirm` command or Studio), and a failing check
 * against it is reported as "Needs a look", never as a Finding.
 */
export const Expectation = z.strictObject({
  id: Id,
  /** What should be true, in plain language. */
  says: z.string().min(1),
  /** The exact expected value, when there is one (e.g. "225.00"). */
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  source: Citation.optional(),
  /** Written by a human only (D39, D40). */
  confirmedBy: z.string().min(1).optional(),
  confirmedAt: z.iso.datetime({ offset: true }).optional(),
});
export type Expectation = z.infer<typeof Expectation>;

export type ExpectationState = 'cited' | 'confirmed' | 'unconfirmed';

/** Cited beats confirmed: a source is the stronger evidence. */
export function expectationState(e: Pick<Expectation, 'source' | 'confirmedBy'>): ExpectationState {
  if (e.source) return 'cited';
  if (e.confirmedBy) return 'confirmed';
  return 'unconfirmed';
}

export const DayStep = z.strictObject({
  id: Id,
  role: Id,
  description: z.string().min(1),
  /**
   * Routes the step uses, as "METHOD /path" or "/path" from the Product Map. Used for static
   * test links now and for change-aware selection later.
   */
  routes: z.array(z.string().min(1)).default([]),
  /** Existing tests that already cover this step. Empty = coverage gap. */
  testLinks: TestLinks,
  /** What must be true after this step, each with where that comes from. */
  expectations: z.array(Expectation).default([]),
});
export type DayStep = z.infer<typeof DayStep>;

/**
 * A sync point between Roles (docs/decisions.md D26). After `by` finishes Day step `after`,
 * every Role in `unblocks` may start its Day step `before`. The Compiler turns this into a
 * `signal` step in one Script and `waitFor: { signal }` steps in the others.
 */
export const TimelineEntry = z.strictObject({
  name: Id,
  by: Id,
  after: Id,
  unblocks: z.array(z.strictObject({ role: Id, before: Id })).min(1),
  note: z.string().optional(),
});
export type TimelineEntry = z.infer<typeof TimelineEntry>;

/** A scenario in plain language, written per Role, reviewed by a human before it runs. */
export const Day = z
  .strictObject({
    kind: z.literal('Day'),
    version: SpecVersion,
    id: Id,
    title: z.string().min(1),
    description: z.string().optional(),
    roles: z.array(Id).min(1),
    /** A normal day or a busy one; the Planner writes both per Role. */
    variant: z.enum(['normal', 'busy']).optional(),
    steps: z.array(DayStep).min(1),
    /** The source of truth for who waits for whom. Reviewed here, compiled into Scripts. */
    timeline: z.array(TimelineEntry).default([]),
    ...reviewFields,
  })
  .superRefine(checkApproval)
  .superRefine((day, ctx) => {
    const seen = new Map<string, string>();
    day.steps.forEach((step, i) => {
      step.expectations.forEach((e, j) => {
        const other = seen.get(e.id);
        if (other)
          ctx.addIssue({
            code: 'custom',
            path: ['steps', i, 'expectations', j, 'id'],
            message: `duplicate expectation id "${e.id}" (also in step "${other}")`,
          });
        seen.set(e.id, step.id);
      });
    });
  });
export type Day = z.infer<typeof Day>;
