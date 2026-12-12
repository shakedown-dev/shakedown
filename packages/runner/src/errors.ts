/** A problem found before any browser opens: bad files, review gate, target check, reset hook. */
export class RunSetupError extends Error {
  readonly kind:
    | 'spec'
    | 'review-gate'
    | 'target'
    | 'reset'
    | 'data'
    | 'selection'
    | 'driver'
    | 'baselines';
  constructor(kind: RunSetupError['kind'], message: string) {
    super(message);
    this.name = 'RunSetupError';
    this.kind = kind;
  }
}
