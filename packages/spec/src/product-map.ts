import { z } from 'zod';
import { Id, SpecVersion, TestLinkKind } from './common.js';

/** What Discovery learned about the app. Written by AI or by hand, reviewed like code. */
export const ProductMap = z.strictObject({
  kind: z.literal('ProductMap'),
  version: SpecVersion,
  app: z.strictObject({ name: z.string().min(1), description: z.string().optional() }),
  features: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().min(1),
        routes: z.array(z.string()).default([]),
        roles: z.array(Id).default([]),
      }),
    )
    .default([]),
  roles: z
    .array(z.strictObject({ id: Id, permissions: z.array(z.string()).default([]) }))
    .default([]),
  routes: z
    .array(
      z.strictObject({
        method: z.string().optional(),
        path: z.string().min(1),
        handler: z.string().optional(),
        roles: z.array(Id).default([]),
      }),
    )
    .default([]),
  dataModel: z
    .array(z.strictObject({ entity: z.string().min(1), fields: z.array(z.string()).default([]) }))
    .default([]),
  tests: z.array(z.strictObject({ kind: TestLinkKind, ref: z.string().min(1) })).default([]),
});
export type ProductMap = z.infer<typeof ProductMap>;
