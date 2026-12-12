import { z } from 'zod';
import { Id, SpecVersion, TestLinkKind } from './common.js';

/**
 * Where a Product Map entry came from. `static`: found by Shakedown's scanners in the code, with
 * a source location. `ai`: inferred by a model (the user's coding agent or built-in mode) and
 * not confirmed by analysis. Reviewers see the two separately.
 */
export const Provenance = z.enum(['static', 'ai']);
export type Provenance = z.infer<typeof Provenance>;

/** "path/to/file:line", relative to the repo root. */
const Source = z.string().regex(/^[^:\s][^:]*(:\d+)?$/, 'must look like "path/to/file:line"');

const tracked = {
  provenance: Provenance.default('ai'),
  source: Source.optional(),
};

/** What Discovery learned about the app. Written by tools and AI, reviewed like code. */
export const ProductMap = z.strictObject({
  kind: z.literal('ProductMap'),
  version: SpecVersion,
  app: z.strictObject({ name: z.string().min(1), description: z.string().optional() }),
  /** Role packs that fit this app (data files in @shakedown-dev/rolepacks). */
  rolePacks: z
    .array(
      z.strictObject({
        id: Id,
        confidence: z.number().min(0).max(1),
        reason: z.string().optional(),
        provenance: Provenance.default('ai'),
      }),
    )
    .default([]),
  features: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().min(1),
        routes: z.array(z.string()).default([]),
        roles: z.array(Id).default([]),
        ...tracked,
      }),
    )
    .default([]),
  roles: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().optional(),
        permissions: z.array(z.string()).default([]),
        ...tracked,
      }),
    )
    .default([]),
  routes: z
    .array(
      z.strictObject({
        method: z.string().optional(),
        path: z.string().min(1),
        handler: z.string().optional(),
        roles: z.array(Id).default([]),
        ...tracked,
      }),
    )
    .default([]),
  dataModel: z
    .array(
      z.strictObject({
        entity: z.string().min(1),
        fields: z.array(z.string()).default([]),
        ...tracked,
      }),
    )
    .default([]),
  /** Existing tests: the inventory test links point into. Found statically. */
  tests: z
    .array(
      z.strictObject({
        kind: TestLinkKind,
        ref: z.string().min(1),
        ...tracked,
      }),
    )
    .default([]),
  /** Docs that describe the product (README, docs/). */
  docs: z
    .array(z.strictObject({ path: z.string().min(1), title: z.string().optional() }))
    .default([]),
});
export type ProductMap = z.infer<typeof ProductMap>;
