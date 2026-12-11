import type { RunEventSource } from '@shakedown-dev/core';

/**
 * The live view only reads. It takes a RunEventSource (which cannot emit) and never
 * anything that could change timing or results. A Run gives the same result with or
 * without --live (to be enforced by a test in Phase 4).
 */
export interface LiveSession {
  close(): Promise<void>;
}

export interface LiveOptions {
  port?: number;
}

/** TODO(phase-4): stream events and browser screencasts to Studio. */
export function attachLive(_source: RunEventSource, _options: LiveOptions = {}): LiveSession {
  throw new Error('@shakedown-dev/live is not implemented yet (planned for Phase 4).');
}
