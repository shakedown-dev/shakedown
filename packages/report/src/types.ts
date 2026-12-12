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
  status: 'passed' | 'failed' | 'stopped';
  steps: StepResult[];
  /** Playwright trace files for the Shift, relative to the Run directory. */
  traces: string[];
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
