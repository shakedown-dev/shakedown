import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Version of the core, used in the user-agent and in Run output. */
export const CORE_VERSION: string = (require('../package.json') as { version: string }).version;
