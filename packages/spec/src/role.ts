import { z } from 'zod';
import { Id, SpecVersion } from './common.js';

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
});
export type Role = z.infer<typeof Role>;
