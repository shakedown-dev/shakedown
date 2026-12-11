import { z } from 'zod';

/** Lower-case identifier used to reference Roles, Days, Scripts, steps and Invariants. */
export const Id = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]*$/,
    'must be lower-case letters, digits, "-" or "_", starting with a letter or digit',
  );

/** Every spec file declares its schema version so formats can evolve safely. */
export const SpecVersion = z.literal(1);

export const ReviewStatus = z.enum(['draft', 'approved', 'rejected']);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

/**
 * Review fields shared by Day and Script. An approved file must say who approved it and when,
 * so that nothing runs on an anonymous approval.
 */
export const reviewFields = {
  status: ReviewStatus.default('draft'),
  approvedBy: z.string().min(1).optional(),
  approvedAt: z.iso.datetime({ offset: true }).optional(),
};

export function checkApproval(
  value: { status: ReviewStatus; approvedBy?: string | undefined; approvedAt?: string | undefined },
  ctx: z.core.$RefinementCtx,
): void {
  if (value.status === 'approved') {
    if (!value.approvedBy) {
      ctx.addIssue({
        code: 'custom',
        path: ['approvedBy'],
        message: 'is required when status is "approved"',
      });
    }
    if (!value.approvedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['approvedAt'],
        message: 'is required when status is "approved"',
      });
    }
  }
}

export const TestLinkKind = z.enum(['unit', 'integration', 'e2e']);
export const TestLinkSource = z.enum(['static', 'ai', 'coverage']);

/**
 * A link from a step to an existing test that already exercises the same behaviour.
 * `ref` is "path/to/test-file#test name". An empty list of links marks a coverage gap.
 */
export const TestLink = z.strictObject({
  kind: TestLinkKind,
  ref: z.string().regex(/^[^#\s][^#]*#.+$/, 'must look like "path/to/test-file#test name"'),
  source: TestLinkSource,
  confidence: z.number().min(0).max(1),
});
export type TestLink = z.infer<typeof TestLink>;

export const TestLinks = z.array(TestLink).default([]);
