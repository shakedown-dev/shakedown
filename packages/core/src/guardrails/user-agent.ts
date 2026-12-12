import { PRODUCT, userAgentFor } from '@shakedown-dev/spec';
import { CORE_VERSION } from '../version.js';

export const PROJECT_URL = PRODUCT.projectUrl;

/** The user-agent every browser context and request carries. Not configurable. */
export function userAgent(version: string = CORE_VERSION): string {
  return userAgentFor(version);
}
