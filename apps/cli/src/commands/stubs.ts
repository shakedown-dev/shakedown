import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

export function init(io: Io): number {
  io.out(`${PRODUCT.bin} init is not implemented yet.`);
  io.out(`For now, copy examples/demo-pharmacy/${PRODUCT.specDir}/ as a starting point and edit`);
  io.out(
    `${PRODUCT.configFile} (baseUrl, reset hook, targets), then run \`${PRODUCT.bin} validate <folder>\`.`,
  );
  return 0;
}

export function report(io: Io): number {
  io.out(`The report is in Studio: run \`${PRODUCT.bin} studio --open\`.`);
  io.out(`Each Run also writes run.json and junit.xml to ${PRODUCT.stateDir}/runs/<run-id>/.`);
  return 0;
}
