import { envName, type ToolContext } from '@shakedown-dev/core';
import { createDriver, type Driver } from '@shakedown-dev/drivers';

/**
 * One browser per agent session, reused by every Run the session starts (D45): launching
 * Chromium is the slowest part of a small Run. Each Shift still gets a fresh, isolated context,
 * so results don't depend on what ran before. Closed when the session ends.
 */
export function warmDriver(ctx: Pick<ToolContext, 'service' | 'onClose'>): Promise<Driver> {
  return ctx.service('runner.warm-driver', () => {
    const driver = createDriver('web', { headless: process.env[envName('HEADED')] !== '1' });
    ctx.onClose(async () => {
      await (await driver).close();
    });
    return driver;
  });
}
