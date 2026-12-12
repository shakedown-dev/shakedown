import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  AppProcess,
  createToolContext,
  detectStartCommands,
  isSecretFile,
  redactSecretPatterns,
  safeRepoPath,
} from '../src/index.js';

const temp = () => mkdtemp(join(tmpdir(), `${PRODUCT.slug}-core-`));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

describe('secret files', () => {
  it('recognises secrets files but not examples', () => {
    for (const f of ['.env', 'app/.env.local', 'id_rsa', 'certs/server.key', 'credentials.json'])
      expect(isSecretFile(f)).toBe(true);
    for (const f of ['.env.example', 'src/env.ts', 'README.md'])
      expect(isSecretFile(f)).toBe(false);
  });

  it('refuses paths outside the repo and secrets files', async () => {
    const root = await temp();
    await writeFile(join(root, 'a.txt'), 'x');
    await expect(safeRepoPath(root, 'a.txt')).resolves.toContain('a.txt');
    await expect(safeRepoPath(root, '../etc/passwd')).rejects.toThrow('outside the repository');
    await expect(safeRepoPath(root, '.env')).rejects.toThrow('secrets file');
  });

  it('redacts secret-looking values in text', () => {
    const text = [
      'DB_PASSWORD=hunter2hunter2',
      'apiKey: "abcdef123456"',
      'postgres://app:s3cretpw@db:5432/app',
      'Authorization: Bearer abcdefghijklmnop',
      'key sk-abcdefghijklmnopqrstu',
      'username: cashier1',
    ].join('\n');
    const out = redactSecretPatterns(text);
    for (const s of ['hunter2hunter2', 'abcdef123456', 's3cretpw', 'abcdefghijklmnop', 'sk-abc'])
      expect(out).not.toContain(s);
    expect(out).toContain('username: cashier1');
    expect(out).toContain('postgres://app:[REDACTED]@db:5432/app');
  });
});

describe('detectStartCommands', () => {
  it('ranks package.json dev over start and uses the package manager', async () => {
    const root = await temp();
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { start: 'node server.js', dev: 'vite --port 5173', test: 'x' } }),
    );
    await writeFile(join(root, 'pnpm-lock.yaml'), '');
    const found = await detectStartCommands(root);
    expect(found.map((c) => c.command)).toEqual(['pnpm dev', 'pnpm start']);
    expect(found[0]).toMatchObject({ port: 5173, source: 'package.json scripts.dev' });
  });

  it('finds docker compose and framework entry points', async () => {
    const root = await temp();
    await writeFile(join(root, 'compose.yaml'), 'services:\n  web:\n    ports: ["8080:80"]\n');
    await writeFile(join(root, 'manage.py'), '');
    await mkdir(join(root, 'bin'));
    const found = await detectStartCommands(root);
    expect(found.map((c) => c.command)).toContain('docker compose up');
    expect(found.find((c) => c.command === 'docker compose up')?.port).toBe(8080);
    expect(found.map((c) => c.command)).toContain('python manage.py runserver');
  });
});

describe('AppProcess', () => {
  it('starts an app, waits until it answers, and stops it', async () => {
    const root = await temp();
    const port = await freePort();
    await writeFile(
      join(root, 'server.cjs'),
      `require('node:http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1', () => console.log('ready'));`,
    );
    const app = new AppProcess();
    const status = await app.start(
      root,
      {
        start: `"${process.execPath}" server.cjs`,
        cwd: '.',
        readyPath: '/',
        readyTimeoutMs: 20_000,
        env: {},
      },
      `http://127.0.0.1:${port}`,
    );
    expect(status.running).toBe(true);
    expect(await AppProcess.answers(`http://127.0.0.1:${port}/`)).toBe(true);
    await app.stop();
    expect(await AppProcess.answers(`http://127.0.0.1:${port}/`, 500)).toBe(false);
  });

  it('reports an app that exits before answering', async () => {
    const root = await temp();
    const app = new AppProcess();
    await expect(
      app.start(
        root,
        {
          start: `"${process.execPath}" -e "process.exit(3)"`,
          cwd: '.',
          readyPath: '/',
          readyTimeoutMs: 10_000,
          env: {},
        },
        'http://127.0.0.1:1',
      ),
    ).rejects.toThrow('exited with code 3');
  });
});

describe('createToolContext', () => {
  it('shares services and runs cleanup in reverse order', async () => {
    const ctx = createToolContext({ repoRoot: '/r' });
    const order: string[] = [];
    expect(ctx.service('a', () => ({ n: 1 }))).toBe(ctx.service('a', () => ({ n: 2 })));
    ctx.onClose(() => {
      order.push('first');
    });
    ctx.onClose(() => {
      order.push('second');
    });
    await ctx.close();
    expect(order).toEqual(['second', 'first']);
    expect(ctx.specDir).toBe(`/r/${PRODUCT.slug}`);
  });
});

describe('lineDiff', async () => {
  const { lineDiff } = await import('../src/index.js');
  it('shows changed lines with context and collapses the rest', () => {
    const a = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].join('\n');
    const b = ['a', 'b', 'c', 'X', 'e', 'f', 'g', 'h'].join('\n');
    expect(lineDiff(a, b, 1)).toBe(
      ['  ... 2 unchanged', '  c', '- d', '+ X', '  e', '  ... 1 unchanged', '  g', '+ h'].join(
        '\n',
      ),
    );
    expect(lineDiff(a, a)).toBe('(no changes)');
  });
});
