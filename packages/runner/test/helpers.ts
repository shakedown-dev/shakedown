import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT, parseSpec } from '@shakedown-dev/spec';

export const DEMO_SPEC = fileURLToPath(
  new URL(`../../../examples/demo-pharmacy/${PRODUCT.specDir}`, import.meta.url),
);

export async function tempDir(prefix = `${PRODUCT.slug}-runner-`): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Copies the demo-pharmacy spec folder so tests can change files freely. */
export async function copyDemoSpec(): Promise<string> {
  const dir = await tempDir();
  await cp(DEMO_SPEC, dir, { recursive: true });
  return dir;
}

/** The approval hash of a valid spec file (fixtures approve their own content). */
export function hashOf(text: string): string {
  const r = parseSpec(text, 'fixture.yaml');
  if (!r.ok) throw new Error(`fixture does not parse: ${r.issues[0]?.message}`);
  return r.document.hash;
}

/** Writes a minimal project: a Project file, one Role and the given Script YAML. */
export async function fixtureProject(options: {
  baseUrl: string;
  script: string;
  project?: string;
}): Promise<string> {
  const dir = await tempDir();
  await mkdir(join(dir, 'scripts'), { recursive: true });
  await writeFile(
    join(dir, PRODUCT.configFile),
    `kind: Project
version: 1
name: fixture
baseUrl: ${options.baseUrl}
${options.project ?? ''}`,
  );
  await writeFile(join(dir, 'role.yaml'), 'kind: Role\nversion: 1\nid: visitor\nname: Visitor\n');
  const body = `kind: Script
version: 1
id: fixture-script
role: visitor
${options.script}`;
  await writeFile(
    join(dir, 'scripts', 'script.yaml'),
    `${body}
status: approved
approvedBy: test
approvedAt: 2026-12-11T00:00:00Z
approvedHash: ${hashOf(body)}
`,
  );
  return dir;
}

export interface Recorded {
  path: string;
  userAgent: string | undefined;
  at: number;
}

/** A tiny HTTP server that records every request and serves pages from a map. */
export async function fixtureServer(
  pages: Record<string, { status?: number; html: string; headers?: Record<string, string> }>,
) {
  const requests: Recorded[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    requests.push({ path, userAgent: req.headers['user-agent'], at: performance.now() });
    const page = pages[path];
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(page.status ?? 200, { 'content-type': 'text/html', ...page.headers });
    res.end(page.html);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export const html = (body: string, title = 'Fixture') =>
  `<!doctype html><html><head><title>${title}</title><link rel="icon" href="data:,"></head><body>${body}</body></html>`;
