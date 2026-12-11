import type { ModelProvider } from '@shakedown-dev/models';
import type { Script } from '@shakedown-dev/spec';

export interface StepFailure {
  stepId: string;
  error: string;
  /** Path to the DOM snapshot of the failing step. */
  domSnapshot?: string;
}

/** A proposed change to a Script. Never applied without human approval. */
export interface ScriptPatch {
  scriptId: string;
  /** Unified diff against the Script YAML. */
  diff: string;
  rationale: string;
  before: { screenshot?: string };
  after: { screenshot?: string };
}

export interface HealerDeps {
  model: ModelProvider;
}

/** TODO(phase-5). */
export async function proposePatch(
  _script: Script,
  _failure: StepFailure,
  _deps: HealerDeps,
): Promise<ScriptPatch> {
  throw new Error('@shakedown-dev/healer is not implemented yet (planned for Phase 5).');
}
