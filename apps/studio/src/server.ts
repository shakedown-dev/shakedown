import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, resolve, sep } from 'node:path';
import { loadProject, RunEventBus, type RunEventMap, type RunEventType } from '@shakedown-dev/core';
import type { RunResult } from '@shakedown-dev/report';
import { RunSetupError, runScripts } from '@shakedown-dev/runner';
import { PRODUCT } from '@shakedown-dev/spec';
import { livePage, page, reportPage } from './render.js';

export interface StudioOptions {
  repoRoot: string;
  specDir?: string;
  stateDir?: string;
  /** Default 4400; 0 picks a free port. */
  port?: number;
}

export interface Studio {
  url: string;
  close(): Promise<void>;
}

/** Evidence files are served as inert types: a captured DOM is shown as text, never run. */
const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.zip': 'application/zip',
  '.json': 'application/json; charset=utf-8',
};

const EVENTS: RunEventType[] = [
  'run:start',
  'run:end',
  'shift:start',
  'shift:end',
  'step:start',
  'step:end',
  'step:result',
  'finding',
];

async function latestRun(stateDir: string): Promise<RunResult | undefined> {
  const base = join(stateDir, 'runs');
  const ids = (await readdir(base).catch(() => [] as string[])).sort().reverse();
  for (const id of ids) {
    try {
      return JSON.parse(await readFile(join(base, id, 'run.json'), 'utf8')) as RunResult;
    } catch {
      // incomplete run folder: try the previous one
    }
  }
  return undefined;
}

/**
 * Studio v1: a local report page and a single-role live view. Server-rendered HTML, a little
 * plain JavaScript, SSE for live events. Binds to 127.0.0.1 only. The live view subscribes to
 * the Runner's read-only event source; watching never changes a Run.
 */
export async function startStudio(options: StudioOptions): Promise<Studio> {
  const specDir = options.specDir ?? join(options.repoRoot, PRODUCT.specDir);
  const stateDir = options.stateDir ?? join(options.repoRoot, PRODUCT.stateDir);
  const runsDir = join(stateDir, 'runs');
  const clients = new Set<ServerResponse>();
  let running = false;

  const send = (type: RunEventType, payload: unknown) => {
    const frame = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const c of clients) c.write(frame);
  };

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const html = (status: number, body: string) => {
      res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'",
        'x-content-type-options': 'nosniff',
      });
      res.end(body);
    };
    if (req.method === 'GET' && url.pathname === '/') {
      const project = await loadProject(specDir);
      return html(200, reportPage(project, await latestRun(stateDir)));
    }
    if (req.method === 'GET' && url.pathname === '/live') return html(200, livePage());
    if (req.method === 'GET' && url.pathname.startsWith('/evidence/')) {
      const rel = decodeURIComponent(url.pathname.slice('/evidence/'.length));
      const abs = resolve(runsDir, rel);
      const root = await realpath(runsDir).catch(() => runsDir);
      const real = await realpath(abs).catch(() => undefined);
      if (
        !real ||
        relative(root, real).startsWith('..') ||
        relative(root, real).includes(`..${sep}`)
      ) {
        return html(404, page('Not found', '<p>No such evidence file.</p>'));
      }
      if (!(await stat(real)).isFile())
        return html(404, page('Not found', '<p>No such evidence file.</p>'));
      res.writeHead(200, {
        'content-type': TYPES[extname(real)] ?? 'text/plain; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
      });
      return res.end(await readFile(real));
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      // Same-origin only: another site open in the browser must not be able to start a Run.
      const origin = req.headers.origin;
      const fetchSite = req.headers['sec-fetch-site'];
      if (
        (origin && origin !== `http://${req.headers.host}`) ||
        (fetchSite && fetchSite !== 'same-origin')
      ) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        return res.end('Runs can only be started from Studio itself.');
      }
      if (running) {
        res.writeHead(409, { 'content-type': 'text/plain' });
        return res.end('A Run is already in progress.');
      }
      running = true;
      const bus = new RunEventBus();
      for (const type of EVENTS)
        bus.source.on(type, (p: Readonly<RunEventMap[typeof type]>) => send(type, p));
      res.writeHead(202, { 'content-type': 'text/plain' });
      res.end('Started.');
      runScripts({
        projectDir: specDir,
        mode: 'draft',
        events: bus,
        outDir: runsDir,
        verificationCacheFile: join(stateDir, 'verification.json'),
      })
        .catch((e) =>
          send('run:end', {
            runId: '',
            status: 'failed',
            finishedAt: new Date().toISOString(),
            error: e instanceof RunSetupError ? e.message : String(e),
          }),
        )
        .finally(() => {
          running = false;
        });
      return;
    }
    html(404, page('Not found', '<p>Not found.</p>'));
  };

  const server = createServer((req, res) => {
    handler(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(`Studio error: ${(e as Error).message}`);
    });
  });
  await new Promise<void>((r) => server.listen(options.port ?? 4400, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((r) => {
        for (const c of clients) c.end();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
