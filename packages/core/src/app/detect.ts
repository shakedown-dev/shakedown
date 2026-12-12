import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** A way to start the app that Shakedown found in the repo. */
export interface StartCandidate {
  command: string;
  cwd: string;
  /** Where it came from, e.g. "package.json scripts.dev". */
  source: string;
  /** A port the command or config mentions, if any. */
  port?: number;
  /** Higher is better. */
  score: number;
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

async function packageManager(dir: string): Promise<'pnpm' | 'yarn' | 'bun' | 'npm'> {
  if (await exists(join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await exists(join(dir, 'yarn.lock'))) return 'yarn';
  if ((await exists(join(dir, 'bun.lockb'))) || (await exists(join(dir, 'bun.lock')))) return 'bun';
  return 'npm';
}

const PORT = /(?:--port[ =]|-p[ =]|PORT=|:)(\d{2,5})\b/;

function portIn(text: string): number | undefined {
  const m = PORT.exec(text);
  const n = m ? Number(m[1]) : Number.NaN;
  return n >= 80 && n < 65536 ? n : undefined;
}

/**
 * Finds likely ways to start the app: package.json scripts, docker compose, Django, Rails,
 * Laravel. Pure detection; nothing is run. Ordered best first.
 */
export async function detectStartCommands(repoRoot: string, cwd = '.'): Promise<StartCandidate[]> {
  const dir = join(repoRoot, cwd);
  const out: StartCandidate[] = [];
  const pkgText = await readFile(join(dir, 'package.json'), 'utf8').catch(() => undefined);
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { scripts?: Record<string, string> };
      const pm = await packageManager(dir);
      const run = (name: string) => (pm === 'npm' ? `npm run ${name}` : `${pm} ${name}`);
      const ranks: Record<string, number> = { dev: 90, start: 80, serve: 70, 'start:dev': 75 };
      for (const [name, body] of Object.entries(pkg.scripts ?? {})) {
        const score = ranks[name];
        if (score === undefined) continue;
        const port = portIn(body);
        out.push({
          command: run(name),
          cwd,
          source: `package.json scripts.${name}`,
          ...(port ? { port } : {}),
          score,
        });
      }
    } catch {
      // not JSON: ignore
    }
  }
  for (const f of ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']) {
    const text = await readFile(join(dir, f), 'utf8').catch(() => undefined);
    if (text === undefined) continue;
    const port = /["']?(\d{2,5}):\d{2,5}["']?/.exec(text)?.[1];
    out.push({
      command: 'docker compose up',
      cwd,
      source: f,
      ...(port ? { port: Number(port) } : {}),
      score: 60,
    });
    break;
  }
  if (await exists(join(dir, 'manage.py')))
    out.push({
      command: 'python manage.py runserver',
      cwd,
      source: 'manage.py',
      port: 8000,
      score: 65,
    });
  if (await exists(join(dir, 'bin', 'rails')))
    out.push({ command: 'bin/rails server', cwd, source: 'bin/rails', port: 3000, score: 65 });
  if (await exists(join(dir, 'artisan')))
    out.push({ command: 'php artisan serve', cwd, source: 'artisan', port: 8000, score: 65 });
  return out.sort((a, b) => b.score - a.score || a.command.localeCompare(b.command));
}
