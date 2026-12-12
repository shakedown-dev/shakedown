import { Id } from '@shakedown-dev/spec';
import { z } from 'zod';

/**
 * A role pack: what people who build this kind of app already know about its users. Pure data,
 * so anyone can add a pack without code. The Planner uses it as a head start; nothing in it is
 * assumed true for a given app until Discovery and the code agree.
 */
export const RolePack = z.strictObject({
  kind: z.literal('RolePack'),
  version: z.literal(1),
  id: Id,
  name: z.string().min(1),
  description: z.string().min(1),
  /**
   * Words that suggest this pack when they appear in route paths, entity names or role ids.
   * Lower-case, singular; matched as whole words or word prefixes.
   */
  signals: z.strictObject({
    routes: z.array(z.string().min(2)).default([]),
    entities: z.array(z.string().min(2)).default([]),
    roles: z.array(z.string().min(2)).default([]),
  }),
  roles: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().min(1),
        /** Other names the same kind of user goes by in real apps. */
        aliases: z.array(z.string()).default([]),
        goals: z.array(z.string().min(1)).min(1),
        habits: z.array(z.string().min(1)).default([]),
      }),
    )
    .min(2),
  /** Typical single-role Days, normal and busy. */
  days: z
    .array(
      z.strictObject({
        role: Id,
        variant: z.enum(['normal', 'busy']),
        title: z.string().min(1),
        story: z.string().min(1),
        /** Edge cases worth including: boundaries, limits, last items, retries. */
        edges: z.array(z.string().min(1)).default([]),
      }),
    )
    .min(2),
  /** Typical multi-user collisions (for multi-user Days, Phase 4). */
  collisions: z
    .array(
      z.strictObject({
        title: z.string().min(1),
        roles: z.array(Id).min(2),
        story: z.string().min(1),
      }),
    )
    .default([]),
  /** Business rules worth checking as invariants. */
  rules: z
    .array(z.strictObject({ id: Id, description: z.string().min(1), check: z.string().min(1) }))
    .default([]),
});
export type RolePack = z.infer<typeof RolePack>;
