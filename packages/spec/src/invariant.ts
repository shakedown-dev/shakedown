import { z } from 'zod';
import { Id, SpecVersion } from './common.js';
import { Citation, type ExpectationState } from './day.js';

export const Comparison = z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);

/** Compare a row's field with another field of the same row (e.g. charged = recorded). */
export const FieldRef = z.strictObject({ field: z.string().min(1) });

/** Every row/item returned by the probe must satisfy `field op value`. */
export const InvariantAssertion = z.strictObject({
  every: z.strictObject({
    field: z.string().min(1),
    op: Comparison,
    value: z.union([z.number(), z.string(), z.boolean(), FieldRef]),
  }),
});

export const InvariantProbe = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('http'),
    method: z.enum(['GET', 'POST']).default('GET'),
    path: z.string().startsWith('/'),
    /** Dot path to the array inside the JSON response. Empty = the response itself. */
    select: z.string().default(''),
  }),
  /**
   * A JavaScript module (or TypeScript on Node 23.6+) in your repo, path relative to the spec
   * folder. Its export receives a context object (base URL, Run and checkpoint, a rate-limited
   * fetch) and returns the rows to check. It may use your app's own code, ORM and credentials;
   * core never handles database credentials (D27). SQL probes come later as add-on packages.
   */
  z.strictObject({ type: z.literal('fn'), module: z.string().min(1), export: z.string().min(1) }),
]);

/**
 * A business rule checked at checkpoints and at the end of a Run (e.g. stock >= 0). Like a Day
 * expectation (D40, D50): an invariant that cites no rule and that no human confirmed is
 * unconfirmed, and its failure is "Needs a look", never a Finding.
 */
export const Invariant = z.strictObject({
  kind: z.literal('Invariant'),
  version: SpecVersion,
  id: Id,
  description: z.string().min(1),
  probe: InvariantProbe,
  assert: InvariantAssertion,
  /** Sync point names after which to check, plus "end" for end of Run. */
  checkpoints: z.array(z.string().min(1)).default(['end']),
  /** Where the rule comes from: code, test, docs, a role-pack rule or a recording. */
  source: Citation.optional(),
  /** Written by a human only (`confirm invariant:<id>`). */
  confirmedBy: z.string().min(1).optional(),
  confirmedAt: z.iso.datetime({ offset: true }).optional(),
});
export type Invariant = z.infer<typeof Invariant>;

/** Same states as expectations: cited beats confirmed beats unconfirmed. */
export function invariantState(i: Pick<Invariant, 'source' | 'confirmedBy'>): ExpectationState {
  if (i.source) return 'cited';
  if (i.confirmedBy) return 'confirmed';
  return 'unconfirmed';
}
