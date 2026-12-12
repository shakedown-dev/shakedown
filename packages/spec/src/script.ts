import { z } from 'zod';
import { checkApproval, Id, ReviewStatus, reviewFields, SpecVersion, TestLinks } from './common.js';

/**
 * How a step finds an element. Never text-only, so Arabic/RTL and copy changes stay stable.
 * Priority: data-testid, then ARIA role + accessible name.
 */
export const Target = z.union([
  z.strictObject({ testid: z.string().min(1) }),
  z.strictObject({ role: z.string().min(1), name: z.string().min(1) }),
]);
export type Target = z.infer<typeof Target>;

const stepBase = {
  id: Id,
  /** The Day step this Script step implements; test links are inherited from it. */
  dayStep: Id.optional(),
  /** Only for Scripts without a Day. Prefer links on the Day step. */
  testLinks: TestLinks,
  note: z.string().optional(),
};

const Goto = z.strictObject({ ...stepBase, action: z.literal('goto'), url: z.string().min(1) });
const Click = z.strictObject({ ...stepBase, action: z.literal('click'), target: Target });
const Fill = z.strictObject({
  ...stepBase,
  action: z.literal('fill'),
  target: Target,
  value: z.string(),
});
const Select = z.strictObject({
  ...stepBase,
  action: z.literal('select'),
  target: Target,
  value: z.string(),
});
/**
 * Waits for an element (`target`) or for a sync point another Shift reaches (`signal`).
 * Exactly one of the two. A signal wait whose partner Script isn't in the Run is skipped and
 * noted in the output (docs/decisions.md D26), so every Script still runs on its own.
 */
const WaitFor = z
  .strictObject({
    ...stepBase,
    action: z.literal('waitFor'),
    target: Target.optional(),
    state: z.enum(['visible', 'hidden', 'attached', 'detached']).optional(),
    signal: Id.optional(),
  })
  .superRefine((step, ctx) => {
    if ((step.target === undefined) === (step.signal === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'a waitFor step needs exactly one of target or signal',
      });
    } else if (step.signal !== undefined && step.state !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['state'],
        message: 'only applies when waiting for a target',
      });
    }
  });

/** Marks a sync point as reached, so Shifts waiting for it may continue (D26). */
const Signal = z.strictObject({ ...stepBase, action: z.literal('signal'), name: Id });
/**
 * An HTTP call to the app, for the `http` driver (crowd members, D52). A plain path on the
 * Project's base URL; cookies are kept per Shift. `status` is the expected response status
 * (default: any 2xx or 3xx). Values may use `${data.*}` and `${member.*}`.
 */
const Request = z.strictObject({
  ...stepBase,
  action: z.literal('request'),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().startsWith('/'),
  form: z.record(z.string(), z.string()).optional(),
  json: z.unknown().optional(),
  status: z.number().int().min(100).max(599).optional(),
});
const Expect = z
  .strictObject({
    ...stepBase,
    action: z.literal('expect'),
    target: Target.optional(),
    visible: z.boolean().optional(),
    text: z.string().optional(),
    value: z.string().optional(),
    count: z.number().int().min(0).optional(),
    url: z.string().optional(),
    /**
     * The Day expectation this check asserts (D40). Decides whether a failure is a Finding
     * (cited or confirmed) or "Needs a look" (unconfirmed).
     */
    expectation: Id.optional(),
  })
  .superRefine((step, ctx) => {
    const checks = (['visible', 'text', 'value', 'count', 'url'] as const).filter(
      (k) => step[k] !== undefined,
    );
    if (checks.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: `an expect step needs exactly one of visible, text, value, count or url (found ${checks.length})`,
      });
    } else if (checks[0] !== 'url' && !step.target) {
      ctx.addIssue({
        code: 'custom',
        path: ['target'],
        message: `is required for expect ${checks[0]}`,
      });
    }
  });

export const ScriptStep = z.discriminatedUnion('action', [
  Goto,
  Click,
  Fill,
  Select,
  WaitFor,
  Signal,
  Expect,
  Request,
]);
export type ScriptStep = z.infer<typeof ScriptStep>;
export const SCRIPT_ACTIONS = [
  'goto',
  'click',
  'fill',
  'select',
  'waitFor',
  'signal',
  'expect',
  'request',
] as const;

/**
 * Which driver performs a Script. One engine, many surfaces: `web` (a browser) and `http`
 * (plain HTTP calls, for crowd members) exist today; the others arrive with the devices track
 * and plug into the same Runner.
 */
export const DriverKind = z.enum(['web', 'http', 'android', 'ios', 'windows', 'macos']);
export type DriverKind = z.infer<typeof DriverKind>;

/** A Day compiled into exact, replayable steps for one Role. */
export const Script = z
  .strictObject({
    kind: z.literal('Script'),
    version: SpecVersion,
    id: Id,
    role: Id,
    day: Id.optional(),
    title: z.string().optional(),
    /** The surface this Role uses. Default: web. */
    driver: DriverKind.default('web'),
    /** Seed for any generated data. Same Script + same seed + same build = same result. */
    seed: z.number().int().default(1),
    /** Values available as ${data.*} in step fields. */
    data: z.record(z.string(), z.unknown()).default({}),
    steps: z.array(ScriptStep).min(1),
    /**
     * Set when a healing patch changed targets after the UI changed (D43): when, which steps,
     * and the status the Script had before. The patched Script is a draft again.
     */
    healed: z
      .strictObject({
        at: z.iso.datetime({ offset: true }),
        steps: z.array(Id).min(1),
        previousStatus: ReviewStatus,
      })
      .optional(),
    ...reviewFields,
  })
  .superRefine(checkApproval)
  .superRefine((script, ctx) => {
    const seen = new Map<string, number>();
    script.steps.forEach((step, i) => {
      const prev = seen.get(step.id);
      if (prev !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i, 'id'],
          message: `duplicate step id "${step.id}" (also used by step ${prev + 1})`,
        });
      }
      seen.set(step.id, i);
    });
  });
export type Script = z.infer<typeof Script>;
