import { z } from 'zod';
import { Id, SpecVersion } from './common.js';

export const ScreenshotPolicy = z.enum(['all', 'issues', 'none']);
export type ScreenshotPolicy = z.infer<typeof ScreenshotPolicy>;
export const EvidencePolicy = z.enum(['full', 'failures', 'none']);
export type EvidencePolicy = z.infer<typeof EvidencePolicy>;

/**
 * How strict the review gate is (see docs/decisions.md, S3).
 * - draft: local default and for coding agents; runs unapproved files, labels every result "draft".
 * - ci: default when CI=true; runs approved files only unless --allow-unapproved.
 * - signoff: never runs anything unapproved; forces screenshots "all" and evidence "full".
 *
 * Deliberately not a shakedown.yaml setting: a committed config must not be able to turn CI
 * into draft mode. It comes from --mode or the environment.
 */
export const RunMode = z.enum(['draft', 'ci', 'signoff']);
export type RunMode = z.infer<typeof RunMode>;

/** --mode wins; otherwise ci when the CI environment variable is set, else draft. */
export function resolveRunMode(
  flag: RunMode | undefined,
  env: Record<string, string | undefined> = process.env,
): RunMode {
  if (flag) return flag;
  const ci = env.CI?.trim().toLowerCase();
  return ci && ci !== '0' && ci !== 'false' ? 'ci' : 'draft';
}

/** Evidence settings for a Run. Sign-off mode forces screenshots "all" and evidence "full". */
export const RunConfig = z.strictObject({
  screenshots: ScreenshotPolicy.default('issues'),
  evidence: EvidencePolicy.default('failures'),
  headless: z.boolean().default(true),
  /** Per-action timeout in milliseconds. */
  actionTimeoutMs: z.number().int().positive().default(5000),
  /** Largest crowd a Run accepts (D52). Not load testing: at most 500. */
  crowdMax: z.number().int().min(2).max(500).default(100),
  /**
   * Opt-in: pin the app's wall clock so time-dependent UI ("today", greetings, expiry dates)
   * renders the same on every run (D28). Timers keep running; only the current time is fixed.
   */
  clock: z.strictObject({ fixedTime: z.iso.datetime({ offset: true }) }).optional(),
});
export type RunConfig = z.infer<typeof RunConfig>;

/** Default for public hosts (verified, or listed in `targets.allowedHosts`). */
export const DEFAULT_REQUESTS_PER_SECOND = 10;
/** Default for loopback, private-network and `*.local`/`*.internal` hosts: your own app (D54). */
export const DEFAULT_LOCAL_REQUESTS_PER_SECOND = 50;
export const DEFAULT_BURST = 20;

export const RateLimitConfig = z.strictObject({
  /** Requests per second per host, shared across all Shifts in a Run. */
  requestsPerSecond: z.number().positive().max(1000).default(DEFAULT_REQUESTS_PER_SECOND),
  burst: z.number().int().positive().default(DEFAULT_BURST),
});
export type RateLimitConfig = z.infer<typeof RateLimitConfig>;

export const TargetsConfig = z.strictObject({
  /** Hosts you own that may be tested without ownership verification. */
  allowedHosts: z.array(z.string().min(1)).default([]),
  /** Token published at /.well-known/shakedown.txt or in DNS TXT to prove ownership. */
  verificationToken: z.string().min(16).optional(),
});
export type TargetsConfig = z.infer<typeof TargetsConfig>;

export const ResetHook = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('http'),
    method: z.enum(['POST', 'PUT', 'GET']).default('POST'),
    path: z.string().startsWith('/'),
  }),
  z.strictObject({ type: z.literal('none') }),
]);
export type ResetHook = z.infer<typeof ResetHook>;

/**
 * How to start the app under test for agent sessions and the terminal entry point. The command
 * is run from `cwd` (relative to the repo root) and must be reviewed like any committed script;
 * tools only run a command written here or one Shakedown detected itself.
 */
export const AppConfig = z.strictObject({
  start: z.string().min(1),
  cwd: z.string().default('.'),
  /** Path polled until it answers (any HTTP status below 500). */
  readyPath: z.string().startsWith('/').default('/'),
  readyTimeoutMs: z.number().int().positive().max(600_000).default(60_000),
  /** Extra environment variables for the app process (never secrets: use your own env). */
  env: z.record(z.string(), z.string()).default({}),
});
export type AppConfig = z.infer<typeof AppConfig>;

/** shakedown.yaml: one per project. */
export const ProjectConfig = z.strictObject({
  kind: z.literal('Project'),
  version: SpecVersion,
  name: Id,
  baseUrl: z.url(),
  app: AppConfig.optional(),
  reset: ResetHook.default({ type: 'none' }),
  targets: TargetsConfig.default({ allowedHosts: [] }),
  /**
   * One limit for every host. Left out, the limit depends on the host: 50 requests/s for
   * loopback and private-network hosts, 10/s for public ones (D54).
   */
  rateLimit: RateLimitConfig.optional(),
  run: RunConfig.default({
    screenshots: 'issues',
    evidence: 'failures',
    headless: true,
    actionTimeoutMs: 5000,
    crowdMax: 100,
  }),
  /** Shared values available as ${data.*} in every Script (e.g. seeded test accounts). */
  data: z.record(z.string(), z.unknown()).default({}),
});
export type ProjectConfig = z.infer<typeof ProjectConfig>;

/** Applies sign-off rules: a sign-off pack needs full evidence. */
export function effectiveRunConfig(run: RunConfig, mode: RunMode): RunConfig {
  return mode === 'signoff' ? { ...run, screenshots: 'all', evidence: 'full' } : run;
}
