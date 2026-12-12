/**
 * Odd-numbered Node releases are never LTS. Shakedown still runs on them, but results are
 * only tested on even (LTS) releases, so the CLI says so once at startup.
 */
import { PRODUCT } from '@shakedown-dev/spec';

export function nodeVersionWarning(version: string = process.versions.node): string | undefined {
  const major = Number(version.split('.')[0]);
  if (!Number.isInteger(major) || major % 2 === 0) return undefined;
  return `Warning: Node ${version} is not an LTS release. ${PRODUCT.name} is tested on Node 22 and 24; use an even-numbered release (24 recommended).`;
}
