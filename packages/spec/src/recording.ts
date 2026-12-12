import { z } from 'zod';
import { Id, SpecVersion } from './common.js';
import { DriverKind, Target } from './script.js';

/**
 * A person's real use of the app as one Role, captured as intent (S11, D49): typed actions on
 * stable targets, the accessibility info around each target and the screen diff after each
 * step. Never coordinates, never what was typed into a secret field.
 */

/** The accessibility info around a target, so a reader (or an agent) knows what it was. */
export const RecordingContext = z.strictObject({
  role: z.string().optional(),
  name: z.string().optional(),
  /** The field's label, for inputs. */
  label: z.string().optional(),
  /** The nearest landmark, e.g. `form "New sale"`. */
  landmark: z.string().optional(),
  /** The nearest heading above it. */
  heading: z.string().optional(),
});
export type RecordingContext = z.infer<typeof RecordingContext>;

export const RecordingStep = z
  .strictObject({
    id: Id,
    action: z.enum(['goto', 'click', 'fill', 'select']),
    /** goto: a path on the app (relative to the base URL). */
    url: z.string().min(1).optional(),
    /** Absent when the element had no test id and no unique role + name: replay refuses it. */
    target: Target.optional(),
    /**
     * fill/select: what was entered. For a secret field this is a `${data.*}` placeholder,
     * never the typed value.
     */
    value: z.string().optional(),
    /** The field was a secret (password, one-time code, card number): its value was not kept. */
    secret: z.boolean().optional(),
    context: RecordingContext.optional(),
    /** Where the app was after the step (a path). */
    at: z.string().optional(),
    /** What changed on screen after the step, as a compact perception diff (observed only). */
    screen: z.string().optional(),
  })
  .superRefine((s, ctx) => {
    if (s.action === 'goto' && !s.url)
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'is required for goto' });
    if ((s.action === 'fill' || s.action === 'select') && s.value === undefined)
      ctx.addIssue({ code: 'custom', path: ['value'], message: `is required for ${s.action}` });
  });
export type RecordingStep = z.infer<typeof RecordingStep>;

/**
 * A value the person marked as expected while recording ("Check this"). These become checks
 * cited as `recording` (`<recording id>#<check id>`), which count as confirmed.
 */
export const RecordingCheck = z.strictObject({
  id: Id,
  /** The step after which the value was marked. */
  after: Id,
  target: Target,
  property: z.enum(['text', 'value', 'visible']),
  /** The value shown when it was marked (absent for `visible`). */
  value: z.string().optional(),
  context: RecordingContext.optional(),
});
export type RecordingCheck = z.infer<typeof RecordingCheck>;

/**
 * A value the screen happened to show, not marked. Stored for context only: never an
 * expectation, because the app may already be wrong.
 */
export const ObservedValue = z.strictObject({
  after: Id,
  target: Target,
  value: z.string(),
});
export type ObservedValue = z.infer<typeof ObservedValue>;

export const Recording = z
  .strictObject({
    kind: z.literal('Recording'),
    version: SpecVersion,
    id: Id,
    role: Id,
    title: z.string().optional(),
    driver: DriverKind.default('web'),
    recordedAt: z.iso.datetime({ offset: true }).optional(),
    /** Who recorded it (git user), for reviewers. */
    recordedBy: z.string().optional(),
    steps: z.array(RecordingStep).min(1),
    checks: z.array(RecordingCheck).default([]),
    observed: z.array(ObservedValue).default([]),
  })
  .superRefine((r, ctx) => {
    const steps = new Set<string>();
    r.steps.forEach((s, i) => {
      if (steps.has(s.id))
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i, 'id'],
          message: `duplicate step id "${s.id}"`,
        });
      steps.add(s.id);
    });
    const checks = new Set<string>();
    r.checks.forEach((c, i) => {
      if (checks.has(c.id))
        ctx.addIssue({
          code: 'custom',
          path: ['checks', i, 'id'],
          message: `duplicate check id "${c.id}"`,
        });
      checks.add(c.id);
      if (!steps.has(c.after))
        ctx.addIssue({
          code: 'custom',
          path: ['checks', i, 'after'],
          message: `no step "${c.after}"`,
        });
    });
  });
export type Recording = z.infer<typeof Recording>;
