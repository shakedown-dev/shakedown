import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Version of the Shakedown core, used in the user-agent and in Run output. */
export const SHAKEDOWN_VERSION: string = (require('../package.json') as { version: string })
  .version;
