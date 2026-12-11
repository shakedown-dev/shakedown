import type { Io } from '../io.js';

export function init(io: Io): number {
  io.out('shakedown init is not implemented yet.');
  io.out('For now, copy examples/demo-pharmacy/shakedown/ as a starting point and edit');
  io.out('shakedown.yaml (baseUrl, reset hook, targets), then run `shakedown validate <folder>`.');
  return 0;
}

export function report(io: Io): number {
  io.out('shakedown report is not implemented yet (HTML reports arrive in Phase 4).');
  io.out('Each Run already writes run.json and junit.xml to .shakedown/runs/<run-id>/.');
  return 0;
}
