import { SHAKEDOWN_VERSION } from '../version.js';

export const PROJECT_URL = 'https://github.com/shakedown-dev/shakedown';

/** The user-agent every Shakedown browser context and request carries. Not configurable. */
export function userAgent(version: string = SHAKEDOWN_VERSION): string {
  return `Shakedown/${version} (+${PROJECT_URL})`;
}
