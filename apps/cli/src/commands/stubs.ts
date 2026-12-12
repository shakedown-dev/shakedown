import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

export function report(io: Io): number {
  io.out(`The report is in Studio: run \`${PRODUCT.bin} studio --open\`.`);
  io.out(`Each Run also writes run.json and junit.xml to ${PRODUCT.stateDir}/runs/<run-id>/.`);
  return 0;
}
