import type { Io } from '../io.js';

export function init(io: Io): number {
  io.out('shakedown init is not implemented yet.');
  io.out('For now, copy examples/demo-pharmacy/shakedown/ as a starting point and edit');
  io.out('shakedown.yaml (baseUrl, reset hook, targets), then run `shakedown validate <folder>`.');
  return 0;
}

export function report(io: Io): number {
  io.out('The report is in Studio: run `shakedown studio --open`.');
  io.out('Each Run also writes run.json and junit.xml to .shakedown/runs/<run-id>/.');
  return 0;
}
