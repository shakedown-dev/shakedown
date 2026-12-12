import { PRODUCT } from '@shakedown-dev/core';
import { createHttpDriver } from './http/driver.js';
import { type Driver, type DriverKind, DriverUnavailableError } from './types.js';
import { createWebDriver, type WebLaunch } from './web/driver.js';

export interface CreateDriverOptions {
  headless: boolean;
  /** Web only: launches the browser (tests, other browser channels). */
  launch?: WebLaunch;
}

/** Drivers this version can run. The devices track adds the others behind the same interface. */
export const AVAILABLE_DRIVERS: readonly DriverKind[] = ['web', 'http'];

const PLANNED: Record<Exclude<DriverKind, 'web' | 'http'>, string> = {
  android: 'Android emulators arrive with the devices track.',
  ios: 'iOS simulators arrive with the devices track and need a macOS host.',
  windows: 'Windows desktop apps arrive with the devices track.',
  macos: 'macOS desktop apps arrive with the devices track and need a macOS host.',
};

/** Throws DriverUnavailableError for a driver that can't run here, before anything starts. */
export function assertDriverAvailable(kind: DriverKind): void {
  if (kind === 'web' || kind === 'http') return;
  throw new DriverUnavailableError(
    kind,
    `The "${kind}" driver is not available in this version of ${PRODUCT.name}. ${PLANNED[kind]}`,
  );
}

export async function createDriver(
  kind: DriverKind,
  options: CreateDriverOptions,
): Promise<Driver> {
  assertDriverAvailable(kind);
  if (kind === 'http') return createHttpDriver();
  return createWebDriver({
    headless: options.headless,
    ...(options.launch ? { launch: options.launch } : {}),
  });
}
