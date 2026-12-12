import type { Finding } from './findings.js';

/**
 * `needs-look`: a check against an expected value no source or human has confirmed failed
 * (D40). Reported apart from Findings, never fails the Run, and the Shift continues.
 */
export type StepStatus = 'passed' | 'failed' | 'skipped' | 'stopped' | 'needs-look';

/** Every event the Runner emits. Payloads are plain data; listeners get frozen copies. */
export interface RunEventMap {
  'run:start': { runId: string; scripts: string[]; startedAt: string };
  'run:end': { runId: string; status: 'passed' | 'failed'; finishedAt: string };
  'shift:start': { runId: string; shift: string; role: string; script: string };
  'shift:end': { runId: string; shift: string; status: 'passed' | 'failed' | 'stopped' };
  /** A world: the Shifts that share one state reset (a multi-user Day, or one Script). */
  'world:start': { runId: string; world: string; day?: string; shifts: string[] };
  'world:end': { runId: string; world: string };
  /** `tick`: the shift clock's step counter in a multi-user world (D51). */
  'step:start': {
    runId: string;
    shift: string;
    stepId: string;
    index: number;
    action: string;
    tick?: number;
  };
  'step:end': { runId: string; shift: string; stepId: string; index: number; durationMs: number };
  'step:result': {
    runId: string;
    shift: string;
    stepId: string;
    index: number;
    status: StepStatus;
    tick?: number;
    error?: string;
    evidence: string[];
  };
  /** A Shift reached a sync point. */
  sync: { runId: string; shift: string; signal: string; tick: number };
  /** A Shift is waiting for a sync point another Shift will reach. */
  wait: { runId: string; shift: string; signal: string };
  /**
   * A live frame of a Shift's screen, only when a watcher asked for frames (D53): a data URL of
   * a small JPEG. Never stored, never part of a result.
   */
  frame: { runId: string; shift: string; image: string; width: number; height: number };
  /** An invariant was checked at a checkpoint (a sync point or "end"). */
  invariant: {
    runId: string;
    world: string;
    id: string;
    checkpoint: string;
    status: 'passed' | 'failed' | 'needs-look' | 'error';
    state: 'cited' | 'confirmed' | 'unconfirmed';
    message?: string;
  };
  finding: { runId: string; finding: Finding };
}

export type RunEventType = keyof RunEventMap;
export type RunEventListener<T extends RunEventType> = (payload: Readonly<RunEventMap[T]>) => void;

/** The read-only side, given to subscribers such as the future live view. */
export interface RunEventSource {
  on<T extends RunEventType>(type: T, listener: RunEventListener<T>): () => void;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/**
 * Small typed event bus. Watching must never change a Run, so:
 * listeners receive a frozen copy, cannot return anything to the Runner,
 * and a throwing listener is isolated and reported through `onListenerError`.
 */
export class RunEventBus implements RunEventSource {
  readonly #listeners = new Map<RunEventType, Set<(payload: unknown) => void>>();
  readonly #onListenerError: (error: unknown, type: RunEventType) => void;

  constructor(options: { onListenerError?: (error: unknown, type: RunEventType) => void } = {}) {
    this.#onListenerError = options.onListenerError ?? (() => {});
  }

  on<T extends RunEventType>(type: T, listener: RunEventListener<T>): () => void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    const fn = listener as (payload: unknown) => void;
    set.add(fn);
    return () => set.delete(fn);
  }

  emit<T extends RunEventType>(type: T, payload: RunEventMap[T]): void {
    const set = this.#listeners.get(type);
    if (!set || set.size === 0) return;
    const frozen = deepFreeze(structuredClone(payload));
    for (const listener of set) {
      try {
        listener(frozen);
      } catch (error) {
        this.#onListenerError(error, type);
      }
    }
  }

  /** A view that can subscribe but not emit. */
  get source(): RunEventSource {
    return { on: this.on.bind(this) };
  }
}
