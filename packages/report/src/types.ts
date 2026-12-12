import type { Finding, StepStatus } from '@shakedown-dev/core';

export interface StepEvidence {
  screenshot?: string;
  dom?: string;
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
}
