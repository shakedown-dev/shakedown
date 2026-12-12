import { z } from 'zod';
import { Id, SpecVersion } from './common.js';

/** No setting can go above this: Shakedown is not a load-testing tool. */
export const CROWD_HARD_MAX = 500;
/** The default cap on a crowd's size (`run.crowdMax`). */
export const CROWD_DEFAULT_MAX = 100;

/** A kind of user: permissions, goals and habits. */
export const Role = z.strictObject({
  kind: z.literal('Role'),
  version: SpecVersion,
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  permissions: z.array(z.string().min(1)).default([]),
  goals: z.array(z.string().min(1)).default([]),
  habits: z.array(z.string().min(1)).default([]),
  /**
   * A crowd Role (D52): this many members act at once, each a Shift of the Role's Script with
   * its own `${member.n}` (1..count), on the same shift clock. Concurrency logic at small
   * scale, not load testing: capped by `run.crowdMax` (default 100).
   */
  count: z.number().int().min(2).max(CROWD_HARD_MAX).optional(),
  /** Crowd members arrive spread over this many turns of the shift clock (seeded). Default count / 2. */
  arrival: z.strictObject({ spread: z.number().int().min(0).max(10_000) }).optional(),
});
export type Role = z.infer<typeof Role>;
