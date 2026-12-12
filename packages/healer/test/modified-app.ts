import { type ChildProcess, spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '@shakedown-dev/spec';

export const MARKET = fileURLToPath(new URL('../../../examples/demo-marketplace', import.meta.url));

/**
 * A copy of demo-marketplace that a test can edit like a developer would, run from its source
 * with tsx. Its node_modules is a link to the real one.
 */
export async function appCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-app-`));
  for (const p of ['src', 'package.json', 'tsconfig.json', PRODUCT.specDir])
    await cp(join(MARKET, p), join(dir, p), { recursive: true });
  await symlink(join(MARKET, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

export interface RunningApp {
  url: string;
  stop(): Promise<void>;
}

/** Starts the copy's dev server on a free port and points its project file at it. */
export async function startCopy(dir: string): Promise<RunningApp> {
  const tsx = join(MARKET, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child: ChildProcess = spawn(process.execPath, [tsx, 'src/server.ts'], {
    cwd: dir,
    env: { ...process.env, DEMO_MARKETPLACE_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`app did not start:\n${out}`)), 30_000);
    const onData = (d: Buffer) => {
      out += d.toString();
      const m = /listening on (http:\/\/\S+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[1] as string);
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => reject(new Error(`app exited (${code}):\n${out}`)));
  });
  const file = join(dir, PRODUCT.specDir, PRODUCT.configFile);
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(/^baseUrl: .*$/m, `baseUrl: ${url}`),
  );
  return {
    url,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      }),
  };
}
