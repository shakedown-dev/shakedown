import { join, relative, resolve } from 'node:path';
import { RunSetupError, rebuildBaselines } from '@shakedown-dev/runner';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

/**
 * `baselines rebuild --from <ref>` (D48): rebuild healing baselines from another commit's app,
 * the same logic the CI Action uses with the base branch's last green run.
 */
export async function baselinesRebuild(
  options: { from: string; dir: string; prepare?: string; out?: string },
  io: Io,
): Promise<number> {
  const specDir = resolve(io.cwd, options.dir);
  try {
    const { manifest, dir } = await rebuildBaselines({
      specDir,
      from: options.from,
      // Same place `run` reads them from.
      baselinesDir: resolve(io.cwd, options.out ?? join(PRODUCT.stateDir, 'baselines')),
      ...(options.prepare ? { prepare: options.prepare } : {}),
      verificationCacheFile: join(io.cwd, PRODUCT.stateDir, 'verification.json'),
      log: (l) => io.out(l),
    });
    const kept = manifest.scripts.filter((s) => s.baseline);
    io.out(
      `Baselines from ${manifest.ref} (${manifest.commit.slice(0, 12)}): ${kept.length} of ${manifest.scripts.length} Scripts.`,
    );
    for (const s of manifest.scripts.filter((x) => !x.baseline))
      io.out(`  · ${s.id}: ${s.status} at ${manifest.ref}, so it has no baseline`);
    io.out(`  written to ${relative(io.cwd, dir) || '.'}`);
    return 0;
  } catch (e) {
    if (e instanceof RunSetupError) {
      io.err(e.message);
      return 2;
    }
    io.err(`Can't rebuild baselines: ${(e as Error).message.split('\n')[0]}`);
    return 2;
  }
}
