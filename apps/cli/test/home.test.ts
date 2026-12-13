// The bare `shakedown` command: explain when nothing exists, start the app and run when it does.
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { detectAgents } from '../src/commands/home.js';
import { createProgram, type Io } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

function capture(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (l) => out.push(l), err: (l) => err.push(l), cwd };
  return { io, out, err };
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

describe(`bare ${PRODUCT.slug}`, () => {
  it('explains the two options and prints the setup line for the agent it detects', async () => {
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-home-`));
    await writeFile(join(repo, 'CLAUDE.md'), '# notes\n');
    const { io, out } = capture(repo);
    expect(await createProgram(io).run([])).toBe(0);
    const text = out.join('\n');
    expect(text).toContain(`No ${PRODUCT.name} project here yet`);
    expect(text).toContain(`claude mcp add ${PRODUCT.slug} -- npx -y @shakedown-dev/cli mcp`);
    expect(text).not.toContain('codex mcp add');
    expect(text).toContain(`${PRODUCT.bin} build`);
    expect(detectAgents(repo, {})).toEqual(['claude-code']);
  });

  it('starts the app from app.start, runs every Script with no AI, and stops the app', async () => {
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-home-`));
    await cp(join(ROOT, `examples/demo-pharmacy/${PRODUCT.specDir}`), join(repo, PRODUCT.specDir), {
      recursive: true,
    });
    const port = await freePort();
    const server = join(ROOT, 'examples/demo-pharmacy/dist/server.js').replaceAll('\\', '/');
    const yaml = (
      await readFile(join(repo, `${PRODUCT.specDir}/${PRODUCT.configFile}`), 'utf8')
    ).replace(
      /baseUrl: .*/,
      `baseUrl: http://127.0.0.1:${port}\napp:\n  start: '"${process.execPath.replaceAll('\\', '/')}" "${server}"'\n  env: { DEMO_PHARMACY_PORT: "${port}" }`,
    );
    await writeFile(join(repo, `${PRODUCT.specDir}/${PRODUCT.configFile}`), yaml);
    const { io, out, err } = capture(repo);
    const code = await createProgram(io).run(['--mode', 'ci']);
    const text = out.join('\n');
    expect(err).toEqual([]);
    expect(text).toContain('Starting the app');
    expect(text).toContain('✗ F1 cashier/cashier-bulk-sale');
    expect(text).toContain('step 8 "total-is-right"');
    expect(text).toContain('no AI used');
    expect(code).toBe(1);
    // The app was stopped afterwards.
    const after = await fetch(`http://127.0.0.1:${port}/health`).then(
      () => true,
      () => false,
    );
    expect(after).toBe(false);
  });
});
