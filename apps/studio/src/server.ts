import { randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approve,
  confirmExpectations,
  confirmInvariant,
  demoFromEnv,
  demoScrubber,
  findReviewTarget,
  gitUser,
  loadProject,
  ReviewError,
  RunEventBus,
  type RunEventMap,
  type RunEventSource,
  type RunEventType,
  readApprovalRequests,
  reject,
} from '@shakedown-dev/core';
import { attachLive } from '@shakedown-dev/live';
import { readTriage } from '@shakedown-dev/report';
import { RunSetupError, runScripts } from '@shakedown-dev/runner';
import { markSvg, PRODUCT } from '@shakedown-dev/spec';
import { listRunIds, loadRun, loadRuns } from './data.js';
import type { ReviewUi } from './forms.js';
import { type LiveTarget, multiLivePage } from './live-page.js';
import {
  findingPage,
  findingsPage,
  outputPage,
  runDaysPage,
  runOverview,
  runRows,
  runsPage,
  runView,
  shiftPage,
  shiftsPage,
  timelinePage,
} from './pages-run.js';
import {
  approvalsPage,
  dayPage,
  daysPage,
  drafts,
  recordingPage,
  recordingsPage,
  rolePage,
  rolesPage,
  rulePage,
  rulesPage,
  scriptPage,
  scriptsPage,
  searchPage,
} from './pages-spec.js';
import { esc, message, type ShellContext } from './ui.js';

export interface StudioOptions {
  repoRoot: string;
  specDir?: string;
  stateDir?: string;
  /** Default 4400; 0 picks a free port. */
  port?: number;
  /**
   * Demo mode (D60): no local paths, user names or e-mail addresses on any page or event, and a
   * fixed 1920x1080 layout. Default: on when <PREFIX>_DEMO=1.
   */
  demo?: boolean;
  /** Demo pacing for Runs started from Studio, in ms after each step (D60). */
  pace?: number;
  /** One theme for every page; default follows the browser. */
  theme?: 'light' | 'dark';
}

export interface Studio {
  url: string;
  /**
   * Streams a Run started elsewhere (`run --live`) to the live view: read-only, it only
   * subscribes to the source. Returns a function that stops watching.
   */
  watch(source: RunEventSource): () => void;
  /** Resolves true once a browser is watching the live view (false after `timeoutMs`). */
  waitForWatcher(timeoutMs: number): Promise<boolean>;
  close(): Promise<void>;
}

/** Evidence files are served as inert types: a captured DOM is shown as text, never run. */
const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.zip': 'application/zip',
  '.json': 'application/json; charset=utf-8',
};

/** Studio's own font files (SIL OFL 1.1), next to dist/. */
const FONTS_DIR = fileURLToPath(new URL('../assets/fonts/', import.meta.url));

/** Where a review form may send you back to: a path on Studio itself. */
const safeBack = (b: string | null) => (b && /^\/(?![/\\])[^\s]*$/.test(b) ? b : undefined);

const EVENTS: RunEventType[] = [
  'run:start',
  'run:end',
  'shift:start',
  'shift:end',
  'step:start',
  'step:end',
  'step:result',
  'finding',
  'world:start',
  'world:end',
  'sync',
  'wait',
  'invariant',
];

/** Reads a small form body (review forms are a few hundred bytes). */
function readBody(req: IncomingMessage, limit = 16_384): Promise<string> {
  return new Promise((ok, fail) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      body += c;
      if (body.length > limit) {
        fail(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => ok(body));
    req.on('error', fail);
  });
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
  /** The Run going on now, for the sidebar's "Live now". */
  let liveNow: ShellContext['live'];
  // Review forms carry this token; another site open in the browser can't forge it.
  const token = randomBytes(16).toString('hex');
  const demo = options.demo ?? demoFromEnv();
  let gitName = '';
  try {
    gitName = gitUser(options.repoRoot).replace(/\s*<.*$/, '');
  } catch {
    // no git user
  }
  const scrub = demo
    ? demoScrubber({ repoRoot: options.repoRoot, names: gitName ? [gitName] : [] })
    : (t: string) => t;
  /** Marks every page with the demo flag and theme; CSS does the rest. */
  const mark = (body: string) =>
    scrub(
      body.replace(
        /^<!doctype html><html lang="en">/,
        `<!doctype html><html lang="en"${demo ? ' data-demo' : ''}${options.theme ? ` data-theme="${options.theme}"` : ''}>`,
      ),
    );
  const reviewer = (): ReviewUi['reviewer'] => {
    try {
      return { ok: true, name: demo ? 'you' : gitUser(options.repoRoot) };
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  };
  const sameOrigin = (req: IncomingMessage) => {
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    return !(
      (origin && origin !== `http://${req.headers.host}`) ||
      (fetchSite && fetchSite !== 'same-origin')
    );
  };

  const send = (type: RunEventType | 'live', payload: unknown) => {
    // Frames carry only image data; everything else goes through the demo scrubber.
    const data = JSON.stringify(payload);
    const frame = `event: ${type}\ndata: ${type === 'frame' ? data : scrub(data)}\n\n`;
    for (const c of clients) c.write(frame);
  };

  /**
   * Forwards a Run's read-only events to the browsers (D53): the raw events, live frames, and
   * the live model's state (without frames, at most every 100 ms).
   */
  const watch = (source: RunEventSource) => {
    const offs = EVENTS.map((type) =>
      source.on(type, (p: Readonly<RunEventMap[typeof type]>) => send(type, p)),
    );
    offs.push(source.on('frame', (p) => send('frame', p)));
    const live = attachLive(source, { frames: false });
    let pending: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      pending = undefined;
      send('live', live.state());
    };
    const offLive = live.onChange((state) => {
      liveNow =
        state.status === 'running' && state.world
          ? { day: state.world.day ?? state.world.id, tick: state.tick }
          : undefined;
      if (state.status !== 'running') {
        if (pending) clearTimeout(pending);
        flush();
      } else pending ??= setTimeout(flush, 100);
    });
    return () => {
      for (const off of offs) off();
      offLive();
      if (pending) clearTimeout(pending);
      void live.close();
    };
  };

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const html = (status: number, body: string, images = "'self'") => {
      res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': `default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src ${images}`,
        'x-content-type-options': 'nosniff',
      });
      res.end(mark(body));
    };
    const redirect = (to: string) => {
      res.writeHead(303, { location: to });
      res.end();
    };
    /** The project, the Run ids and the sidebar's counts: every page shows them. */
    const context = async () => {
      const project = await loadProject(specDir);
      const runIds = await listRunIds(runsDir);
      const ctx: ShellContext = {
        project: project.config?.name ?? basename(options.repoRoot),
        baseUrl: project.config?.baseUrl ?? '',
        counts: {
          runs: runIds.length,
          days: project.days.size,
          roles: project.roles.size,
          rules: project.invariants.size,
          recordings: project.recordings.size,
          approvals: drafts(project).length,
        },
        live: liveNow,
      };
      return { project, runIds, shell: { ctx } };
    };
    const ui = (): ReviewUi => ({ token, reviewer: reviewer() });
    const notFound = async (what: string) => {
      const { shell } = await context();
      return html(
        404,
        message('Not found', esc(what), { ...shell, active: '', crumbs: [['Not found']] }),
      );
    };
    const seg = url.pathname
      .split('/')
      .slice(1)
      .map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          return '';
        }
      });

    if (req.method === 'GET' && url.pathname === '/') {
      const latest = (await listRunIds(runsDir))[0];
      return redirect(latest ? `/runs/${encodeURIComponent(latest.id)}` : '/runs');
    }
    if (req.method === 'GET' && url.pathname === '/favicon.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'x-content-type-options': 'nosniff' });
      return res.end(markSvg(32).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
    }
    if (req.method === 'GET' && seg[0] === 'assets' && seg[1] === 'fonts' && seg.length === 3) {
      const file = seg[2] ?? '';
      if (!/^[\w.-]+\.woff2$/.test(file)) return notFound('No such file.');
      const data = await readFile(join(FONTS_DIR, file)).catch(() => undefined);
      if (!data) return notFound('No such file.');
      res.writeHead(200, {
        'content-type': 'font/woff2',
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
      return res.end(data);
    }
    if (req.method === 'GET' && seg[0] === 'runs') {
      const { project, runIds, shell } = await context();
      if (seg.length === 1 || seg[1] === '') {
        const rows = runRows(await loadRuns(runsDir), project);
        return html(200, runsPage(rows, url.searchParams, shell, liveNow));
      }
      const id = seg[1] ?? '';
      const i = runIds.findIndex((r) => r.id === id);
      const run = i >= 0 ? await loadRun(runsDir, id) : undefined;
      if (!run) return notFound(`No Run "${id}".`);
      const v = runView(run, project, await readTriage(join(runsDir, id)), {
        older: runIds[i + 1]?.id,
        newer: runIds[i - 1]?.id,
      });
      const [, , tab, sub] = seg;
      if (!tab) return html(200, runOverview(v, await readApprovalRequests(stateDir), shell));
      if (tab === 'findings' && !sub) return html(200, findingsPage(v, shell));
      if (tab === 'findings' && sub) {
        const out = findingPage(v, sub, ui(), shell);
        return out ? html(200, out) : notFound(`No Finding "${sub}" in this Run.`);
      }
      if (tab === 'timeline') return html(200, timelinePage(v, url.searchParams, shell));
      if (tab === 'days') return html(200, runDaysPage(v, shell));
      if (tab === 'shifts' && !sub) return html(200, shiftsPage(v, url.searchParams, shell));
      if (tab === 'shifts' && sub) {
        const out = shiftPage(v, sub, shell);
        return out ? html(200, out) : notFound(`No Shift "${sub}" in this Run.`);
      }
      if (tab === 'output') return html(200, outputPage(v, shell));
      return notFound('No such page.');
    }
    const specSections = ['days', 'scripts', 'roles', 'rules', 'recordings', 'approvals', 'search'];
    if (req.method === 'GET' && specSections.includes(seg[0] ?? '')) {
      const { project, shell } = await context();
      const v = {
        project,
        runs: (await loadRuns(runsDir)).slice(0, 50),
        ui: ui(),
        repoRoot: options.repoRoot,
      };
      const id = seg[1];
      const one = (out: string | undefined, what: string) =>
        out ? html(200, out) : notFound(`No ${what} "${id}".`);
      switch (seg[0]) {
        case 'days':
          return id
            ? one(dayPage(v, id, shell), 'Day')
            : html(200, daysPage(v, url.searchParams, shell));
        case 'scripts':
          return id ? one(scriptPage(v, id, shell), 'Script') : html(200, scriptsPage(v, shell));
        case 'roles':
          return id ? one(rolePage(v, id, shell), 'Role') : html(200, rolesPage(v, shell));
        case 'rules':
          return id ? one(rulePage(v, id, shell), 'business rule') : html(200, rulesPage(v, shell));
        case 'recordings':
          return id
            ? one(recordingPage(v, id, shell), 'recording')
            : html(200, recordingsPage(v, shell));
        case 'approvals':
          return html(
            200,
            approvalsPage(v, await readApprovalRequests(stateDir), url.searchParams, shell),
          );
        default:
          return html(200, searchPage(v, url.searchParams.get('q') ?? '', shell));
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/review') {
      // A human clicked Approve, Reject or Confirm in Studio (D39). Same origin and the page's
      // token only; recorded as the repo's git user, like the terminal command.
      const form = new URLSearchParams(await readBody(req));
      if (!sameOrigin(req) || !req.headers.origin || form.get('token') !== token) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        return res.end('Reviews can only be made from Studio itself.');
      }
      const back = safeBack(form.get('back'));
      const kind = form.get('kind');
      const id = form.get('id') ?? '';
      const action = form.get('action');
      const refused = async (e: unknown) => {
        if (!(e instanceof ReviewError)) throw e;
        const { shell } = await context();
        return html(
          409,
          message(
            'Not reviewed',
            `${esc(e.message)} <a href="${esc(back ?? '/approvals')}">Back</a>`,
            {
              ...shell,
              active: 'approvals',
              crumbs: [['Approvals', '/approvals'], ['Not reviewed']],
            },
          ),
        );
      };
      const items = form.getAll('item');
      if (items.length) {
        // Several Days and Scripts at once, from the Approvals page.
        if (action !== 'approve' && action !== 'reject') {
          res.writeHead(400, { 'content-type': 'text/plain' });
          return res.end('Bad review request.');
        }
        try {
          const project = await loadProject(specDir);
          const by = gitUser(options.repoRoot);
          for (const item of items) {
            const [k, ...rest] = item.split(':');
            if (k !== 'Day' && k !== 'Script')
              throw new ReviewError(`Not a Day or Script: ${item}`);
            const target = findReviewTarget(project, `${k.toLowerCase()}:${rest.join(':')}`);
            if (action === 'approve') await approve(target, by);
            else await reject(target, by, undefined);
          }
        } catch (e) {
          return refused(e);
        }
        return redirect(back ?? '/approvals');
      }
      if (kind === 'Invariant' && action === 'confirm') {
        // Confirming a rule that cites no source (D50): its failures become Findings.
        const project = await loadProject(specDir);
        const file = project.invariantFiles.get(id);
        if (!file) {
          res.writeHead(404, { 'content-type': 'text/plain' });
          return res.end(`No Invariant "${id}".`);
        }
        try {
          await confirmInvariant(resolve(file), gitUser(options.repoRoot));
        } catch (e) {
          return refused(e);
        }
        return redirect(back ?? `/rules/${encodeURIComponent(id)}`);
      }
      if (
        (kind !== 'Day' && kind !== 'Script') ||
        (action !== 'approve' && action !== 'reject' && action !== 'confirm') ||
        (action === 'confirm' && (kind !== 'Day' || !form.get('expectation')))
      ) {
        res.writeHead(400, { 'content-type': 'text/plain' });
        return res.end('Bad review request.');
      }
      try {
        const project = await loadProject(specDir);
        const target = findReviewTarget(project, `${kind.toLowerCase()}:${id}`);
        const by = gitUser(options.repoRoot);
        if (action === 'approve') await approve(target, by);
        else if (action === 'confirm')
          await confirmExpectations(target.file, [form.get('expectation') as string], by);
        else await reject(target, by, form.get('reason')?.trim() || undefined);
        const day = kind === 'Day' ? id : project.scripts.get(id)?.script.day;
        return redirect(back ?? (day ? `/days/${encodeURIComponent(day)}` : '/approvals'));
      } catch (e) {
        return refused(e);
      }
    }
    if (req.method === 'GET' && url.pathname === '/live') {
      const { project, shell } = await context();
      const days = [...project.days.values()];
      const multi = (d: (typeof days)[number]) => d.roles.length > 1 && d.timeline.length > 0;
      const targets: LiveTarget[] = [
        ...days
          .filter(multi)
          .map((d) => ({ id: d.id, label: `${d.title} (${d.roles.join(' + ')})`, multi: true })),
        ...days
          .filter((d) => !multi(d))
          .map((d) => ({ id: d.id, label: `${d.title} (${d.roles.join(', ')})`, multi: false })),
      ];
      // Live frames are data URLs of small JPEGs streamed over the event stream.
      return html(
        200,
        multiLivePage(targets, url.searchParams.get('target') ?? undefined, shell),
        "'self' data:",
      );
    }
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
        return notFound('No such evidence file.');
      }
      if (!(await stat(real)).isFile()) return notFound('No such evidence file.');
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
      if (!sameOrigin(req)) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        return res.end('Runs can only be started from Studio itself.');
      }
      if (running) {
        res.writeHead(409, { 'content-type': 'text/plain' });
        return res.end('A Run is already in progress.');
      }
      const target = new URLSearchParams(await readBody(req).catch(() => '')).get('target');
      running = true;
      const bus = new RunEventBus();
      const stop = watch(bus.source);
      res.writeHead(202, { 'content-type': 'text/plain' });
      res.end('Started.');
      runScripts({
        projectDir: specDir,
        mode: 'draft',
        events: bus,
        frames: true,
        // Studio's report shows the clip of each failed Shift (D58).
        clips: true,
        ...(options.pace ? { pace: options.pace } : {}),
        ...(target && target !== 'all' ? { scripts: [target] } : {}),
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
          stop();
        });
      return;
    }
    return notFound('Not found.');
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
    watch,
    waitForWatcher: async (timeoutMs) => {
      const end = Date.now() + timeoutMs;
      while (clients.size === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      return clients.size > 0;
    },
    close: () =>
      new Promise<void>((r) => {
        for (const c of clients) c.end();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
