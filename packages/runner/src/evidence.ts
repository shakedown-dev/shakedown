import type { EvidencePolicy, ScreenshotPolicy } from '@shakedown-dev/spec';

/** Whether to screenshot a step. `issues` means only steps that failed or stopped the Shift. */
export function wantsScreenshot(policy: ScreenshotPolicy, failed: boolean): boolean {
  return policy === 'all' || (policy === 'issues' && failed);
}

/** Whether to keep DOM snapshot and console/network logs for a step. */
export function wantsStepEvidence(policy: EvidencePolicy, failed: boolean): boolean {
  return policy === 'full' || (policy === 'failures' && failed);
}

/** Whether to keep the Shift's Playwright trace. */
export function wantsTrace(policy: EvidencePolicy, shiftFailed: boolean): boolean {
  return policy === 'full' || (policy === 'failures' && shiftFailed);
}

/** Folder-safe name for a Shift or step. */
export function safeName(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]+/g, '-');
}
