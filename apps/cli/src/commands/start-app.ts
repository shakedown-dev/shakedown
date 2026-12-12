import { dirname, resolve } from 'node:path';
import { AppProcess, loadProject } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

/**
 * `run --start-app` (CI): when nothing answers at the base URL, starts the app with `app.start`
 * from the project file, runs `fn`, and stops the app. Only the configured command is run.
 */
export async function withApp(dir: string, io: Io, fn: () => Promise<number>): Promise<number> {
  const specDir = resolve(io.cwd, dir);
  const project = await loadProject(specDir);
  const config = project.config;
  if (!config || (await AppProcess.answers(config.baseUrl))) return fn();
  if (!config.app) {
    io.err(
      `Nothing answers at ${config.baseUrl}, and ${PRODUCT.configFile} has no app.start. Start the app before this step, or add app.start.`,
    );
    return 2;
  }
  const app = new AppProcess();
  io.out(`Starting the app: ${config.app.start}`);
  try {
    await app.start(dirname(specDir), config.app, config.baseUrl);
  } catch (e) {
    io.err((e as Error).message);
    for (const l of app.status().output.slice(-10)) io.err(`  ${l}`);
    return 2;
  }
  try {
    return await fn();
  } finally {
    await app.stop();
  }
}
