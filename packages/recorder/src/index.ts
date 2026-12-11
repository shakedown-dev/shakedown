import type { Target } from '@shakedown-dev/spec';

/** One thing the person did, captured as intent rather than coordinates. */
export interface RecordedAction {
  at: number;
  action: 'goto' | 'click' | 'fill' | 'select';
  target?: Target;
  /** Secret fields are recorded as a placeholder, never as the typed value. */
  value?: string;
  url: string;
}

export interface Recording {
  role: string;
  baseUrl: string;
  actions: RecordedAction[];
}

export interface RecorderSession {
  stop(): Promise<Recording>;
}

/** TODO(phase-3): headed Playwright or browser-extension recorder. */
export async function startRecording(_options: {
  role: string;
  baseUrl: string;
}): Promise<RecorderSession> {
  throw new Error('@shakedown-dev/recorder is not implemented yet (planned for Phase 3).');
}
