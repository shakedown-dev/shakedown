import { z } from 'zod';
import { checkApproval, Id, reviewFields, SpecVersion, TestLinks } from './common.js';

export const DayStep = z.strictObject({
  id: Id,
  role: Id,
  description: z.string().min(1),
  /** Existing tests that already cover this step. Empty = coverage gap. */
  testLinks: TestLinks,
});
export type DayStep = z.infer<typeof DayStep>;

/** A scenario in plain language, written per Role, reviewed by a human before it runs. */
export const Day = z
  .strictObject({
    kind: z.literal('Day'),
    version: SpecVersion,
    id: Id,
    title: z.string().min(1),
    description: z.string().optional(),
    roles: z.array(Id).min(1),
    steps: z.array(DayStep).min(1),
    ...reviewFields,
  })
  .superRefine(checkApproval);
export type Day = z.infer<typeof Day>;
