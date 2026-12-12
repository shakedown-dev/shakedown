import { z } from 'zod';
import { checkApproval, Id, reviewFields, SpecVersion, TestLinks } from './common.js';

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
  .superRefine(checkApproval);
export type Day = z.infer<typeof Day>;
