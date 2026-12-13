import type { Finding, NeedsLook, StepStatus } from '@shakedown-dev/core';

export interface StepEvidence {
  screenshot?: string;
  dom?: string;
  /** The structured UI tree at the failure, kept for UI drift (healing). */
  tree?: string;
  console?: string;
  network?: string;
}

export interface StepResult {
  index: number;
  id: string;
  action: string;
  dayStep?: string;
  status: StepStatus;
  /** Which check failed, e.g. 'expect text'. Part of the --verify comparison. */
  failedCheck?: string;
  error?: string;
  /** The Day expectation an expect step asserts (D40). */
  expectation?: string;
  /** The step's element was not on the screen: the UI changed (D43). */
  drift?: true;
  /** For a failed value check. `actual` is missing when nothing could be read. */
  expected?: string;
  actual?: string;
  /** Why a step was skipped or what it did beyond pass/fail, e.g. a signal wait with no partner. */
  note?: string;
  /** The shift clock's tick in a multi-user world (D51): the global order of steps. */
  tick?: number;
  durationMs: number;
  testLinks: number;
  evidence: StepEvidence;
}

export interface ShiftResult {
  /** Unique within a Run: "<role>/<script id>". */
  id: string;
  role: string;
  script: string;
  scriptFile: string;
  scriptStatus: 'draft' | 'approved' | 'rejected';
  day?: string;
  seed: number;
  /** A crowd member's number (D52); the Shift id is "<role>#<n>/<script>". */
  member?: number;
  status: 'passed' | 'failed' | 'stopped';
  steps: StepResult[];
  /** Playwright trace files for the Shift, relative to the Run directory. */
  traces: string[];
  /** A GIF of the Shift's last seconds (D58), when it failed or its world's rule broke. */
  clip?: string;
  /** The clip's last frame as a still (PNG): what the report shows before the clip plays. */
  clipPoster?: string;
}

export interface RunOptionsRecord {
  screenshots: 'all' | 'issues' | 'none';
  evidence: 'full' | 'failures' | 'none';
  /**
   * Review-gate mode. A "draft" Run may include unapproved Scripts and must be labelled draft
   * in every output; it is never evidence for CI or a sign-off.
   */
  mode: 'draft' | 'ci' | 'signoff';
  /** True when --allow-unapproved was passed. Always recorded, never hidden. */
  allowUnapproved: boolean;
  /** Scripts that ran without approval because of --allow-unapproved. */
  unapprovedScripts: string[];
  rateLimit: { requestsPerSecond: number; burst: number };
  userAgent: string;
}

export interface RunResult {
  /** `<slug>.run/v1` (the slug comes from PRODUCT). */
  schema: string;
  runId: string;
  toolVersion: string;
  project: string;
  baseUrl: string;
  target: { host: string; reason: string };
  startedAt: string;
  finishedAt: string;
  status: 'passed' | 'failed';
  options: RunOptionsRecord;
  shifts: ShiftResult[];
  findings: Finding[];
  /** Failed checks on unconfirmed expectations: for a human to look at, not Findings (D40). */
  needsLook: NeedsLook[];
  /**
   * Human-review changes in this change set (D47): files approved, rejected, sent back to draft
   * or confirmed since the base ref. Listed in their own section of every CI output.
   */
  approvalChanges?: ApprovalChangesRecord;
  /** What ran and why, when the Run was chosen by change-aware selection (D41, D58). */
  selection?: SelectionRecord;
  /** Invariant checks at checkpoints and at the end of each world (D50). */
  invariants?: InvariantCheckRecord[];
  /** Bisect results (D56), only in a Run started with bisect. */
  bisect?: BisectRecord[];
  /** The worlds of this Run: Shifts that shared one reset (D25, D51). */
  worlds?: { id: string; day?: string; shifts: string[] }[];
}

/** One invariant check. `needs-look`: an unconfirmed rule failed; never fails the Run (D50). */
export interface InvariantCheckRecord {
  id: string;
  description: string;
  checkpoint: string;
  world: string;
  state: 'cited' | 'confirmed' | 'unconfirmed';
  status: 'passed' | 'failed' | 'needs-look' | 'error';
  violations: { index: number; field: string; actual: unknown; expected: string }[];
  error?: string;
  /** The probe's answer, kept as evidence when the check did not pass. */
  evidence?: string;
  /** In a multi-user world: the shift clock's tick when the rule was checked (D56). */
  tick?: number;
}

/**
 * Where an invariant first broke (D56): the rule was probed after every tick of the world, and
 * `step` is the step that ran at `firstBrokenTick`. No `firstBrokenTick`: it never broke.
 */
export interface BisectRecord {
  invariant: string;
  world: string;
  probes: number;
  /** The last tick after which the rule still held (0: before any step). */
  lastPassedTick: number;
  firstBrokenTick?: number;
  step?: { shift: string; stepId: string; action: string };
  violations?: { index: number; field: string; actual: unknown; expected: string }[];
}

export interface ApprovalChangesRecord {
  base: string;
  changes: {
    kind: string;
    id: string;
    file: string;
    change: 'approved' | 'rejected' | 'unapproved' | 'confirmed';
    by?: string;
    items?: string[];
  }[];
}

/** Change-aware selection as the Run recorded it: the base, and why each Day and Script ran. */
export interface SelectionRecord {
  base: string;
  /** Something changed that could affect anything: everything ran. */
  all: boolean;
  days: { id: string; reasons: string[] }[];
  scripts: { id: string; reasons: string[] }[];
  unsure: { path: string; why: string }[];
  ignored: { path: string; why: string }[];
}
