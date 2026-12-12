import { z } from 'zod';
import { Id, SpecVersion } from './common.js';

export const Comparison = z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);

/** Every row/item returned by the probe must satisfy `field op value`. */
export const InvariantAssertion = z.strictObject({
  every: z.strictObject({
    field: z.string().min(1),
    op: Comparison,
    value: z.union([z.number(), z.string(), z.boolean()]),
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
   * A TypeScript/JavaScript module in your repo, path relative to the Shakedown folder. Its
   * export receives a context object and returns the rows to check. It may use your app's own
   * code, ORM and credentials; Shakedown core never handles database credentials (D27).
   * Native SQL probes come later as optional add-on packages.
   */
  z.strictObject({ type: z.literal('fn'), module: z.string().min(1), export: z.string().min(1) }),
]);

/** A business rule checked at checkpoints and at the end of a Run (e.g. stock >= 0). */
export const Invariant = z.strictObject({
  kind: z.literal('Invariant'),
  version: SpecVersion,
  id: Id,
  description: z.string().min(1),
  probe: InvariantProbe,
  assert: InvariantAssertion,
  /** Sync point names after which to check, plus "end" for end of Run. */
  checkpoints: z.array(z.string().min(1)).default(['end']),
});
export type Invariant = z.infer<typeof Invariant>;
