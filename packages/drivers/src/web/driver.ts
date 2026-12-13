import { mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
  type Response,
} from 'playwright';
import type {
  ActionOutcome,
  CapturedImage,
  CaptureOptions,
  Driver,
  DriverAction,
  DriverCapabilities,
  DriverLog,
  DriverSession,
  ElementProperty,
  ElementReading,
  ElementTarget,
  HumanCaptureOptions,
  HumanEvent,
  ScreencastFrame,
  ScreenInfo,
  SessionOptions,
  UiNode,
} from '../types.js';
import { CAPTURE_BINDING, captureScript } from './capture.js';
import { redactTraceZip } from './trace-redact.js';
import { WEB_TREE_SCRIPT } from './tree.js';

export type WebLaunch = (options: { headless: boolean }) => Promise<Browser>;

export interface WebDriverOptions {
  headless: boolean;
  /** For tests and other browsers: launches the browser. Default: Playwright Chromium. */
  launch?: WebLaunch;
}

/** Context settings pinned for every Shift, so runs repeat exactly. */
export const WEB_CONTEXT_DEFAULTS = {
  locale: 'en-US',
  timezoneId: 'UTC',
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
} as const;

export function firstLine(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return (msg.split('\n').find((l) => l.trim()) ?? msg).trim();
}

/** Playwright locator for a target: data-testid first, then exact ARIA role + accessible name. */
export function locate(page: Page, target: ElementTarget): Locator {
  if ('testid' in target) return page.getByTestId(target.testid);
  return page.getByRole(target.role as Parameters<Page['getByRole']>[0], {
    name: target.name,
    exact: true,
  });
}

const WEB_CAPABILITIES: DriverCapabilities = {
  fixedClock: true,
  recording: true,
  logs: true,
  networkPolicy: true,
  humanCapture: true,
  screencast: true,
};

/** The `web` driver: Playwright, one fresh browser context per Shift. */
export async function createWebDriver(options: WebDriverOptions): Promise<Driver> {
  const launch: WebLaunch = options.launch ?? ((o) => chromium.launch({ headless: o.headless }));
  const browser = await launch({ headless: options.headless });
  return {
    kind: 'web',
    capabilities: WEB_CAPABILITIES,
    openSession: (session) => openWebSession(browser, session),
    // Every session is a new browser context: nothing to clear between Runs.
    resetApp: async () => {},
    close: () => browser.close(),
  };
}

async function openWebSession(browser: Browser, o: SessionOptions): Promise<WebSession> {
  const context = await browser.newContext({ userAgent: o.userAgent, ...WEB_CONTEXT_DEFAULTS });
  const session = new WebSession(context, o);
  await session.init();
  return session;
}

/** A web Shift. Exposes `takePolicyViolation` so the Runner can stop a Shift on a blocked host. */
export class WebSession implements DriverSession {
  readonly #context: BrowserContext;
  readonly #o: SessionOptions;
  #page!: Page;
  #blocked: string | undefined;
  #lastDocument: { status: number; headers: Record<string, string> } | undefined;
  #recording = false;
  readonly #listeners = new Set<(log: DriverLog) => void>();

  constructor(context: BrowserContext, options: SessionOptions) {
    this.#context = context;
    this.#o = options;
  }

  async init(): Promise<void> {
    const { network } = this.#o;
    // Guardrails on every request: navigation targets are checked, every request is rate-limited.
    await this.#context.route('**/*', async (route) => {
      const request = route.request();
      let url: URL;
      try {
        url = new URL(request.url());
      } catch {
        return route.continue();
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return route.continue();
      // Main-frame navigations must stay on allowed hosts. Embedded third-party frames and
      // subresources (CDNs, fonts) are not targets, so they are only rate-limited.
      if (request.isNavigationRequest() && request.frame().parentFrame() === null) {
        const decision = await network.checkNavigation(url.hostname);
        if (!decision.allowed) {
          this.#blocked = decision.message;
          return route.abort('blockedbyclient');
        }
      }
      await network.beforeRequest(url.host);
      return route.continue();
    });

    if (this.#o.fixedTime) await this.#context.clock.setFixedTime(new Date(this.#o.fixedTime));

    if (this.#o.recording) {
      await this.#context.tracing.start({
        title: this.#o.name,
        screenshots: this.#o.recording.screenshots,
        snapshots: true,
      });
      this.#recording = true;
    }

    const page = await this.#context.newPage();
    this.#page = page;
    const emit = (log: DriverLog) => {
      for (const l of this.#listeners) l(log);
    };
    page.on('console', (m) =>
      emit({ channel: 'console', line: { type: m.type(), text: m.text() } }),
    );
    page.on('pageerror', (e) =>
      emit({ channel: 'console', line: { type: 'pageerror', text: e.message } }),
    );
    page.on('response', (r: Response) => {
      const req = r.request();
      emit({
        channel: 'network',
        line: {
          method: req.method(),
          url: req.url(),
          status: r.status(),
          type: req.resourceType(),
        },
      });
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        this.#lastDocument = { status: r.status(), headers: r.headers() };
      }
    });
    page.on('requestfailed', (req) =>
      emit({
        channel: 'network',
        line: {
          method: req.method(),
          url: req.url(),
          failure: req.failure()?.errorText ?? 'failed',
          type: req.resourceType(),
        },
      }),
    );
  }

  /** The message of a navigation the network policy refused since the last call, if any. */
  takePolicyViolation(): string | undefined {
    const v = this.#blocked;
    this.#blocked = undefined;
    return v;
  }

  async perform(action: DriverAction): Promise<ActionOutcome> {
    const page = this.#page;
    const timeout = this.#o.timeoutMs;
    try {
      switch (action.kind) {
        case 'open':
          await page.goto(new URL(action.location, this.#o.baseUrl).toString(), {
            timeout,
            waitUntil: 'load',
          });
          break;
        case 'click':
          await locate(page, action.target).click({ timeout });
          await page.waitForLoadState('load', { timeout });
          break;
        case 'fill':
          await locate(page, action.target).fill(action.value, { timeout });
          break;
        case 'select':
          await locate(page, action.target).selectOption(action.value, { timeout });
          break;
        case 'waitFor':
          await locate(page, action.target).waitFor({ state: action.state, timeout });
          break;
        case 'request':
          return { ok: false, error: 'A request step needs driver: http.' };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: firstLine(e) };
    }
  }

  async read<P extends ElementProperty>(
    target: ElementTarget,
    property: P,
  ): Promise<ElementReading[P]> {
    const el = locate(this.#page, target);
    const readers: { [K in ElementProperty]: () => Promise<ElementReading[K]> } = {
      visible: () => el.isVisible(),
      // biome-ignore lint/performance/useDomNodeTextContent: Playwright locator; rendered text is what a user sees
      text: () => el.innerText({ timeout: 250 }),
      value: () => el.inputValue({ timeout: 250 }),
      count: () => el.count(),
    };
    return readers[property]() as Promise<ElementReading[P]>;
  }

  location(): string {
    return this.#page.url();
  }

  async isSecretInput(target: ElementTarget): Promise<boolean> {
    const type = await locate(this.#page, target)
      .getAttribute('type', { timeout: this.#o.timeoutMs })
      .catch(() => null);
    return type === 'password';
  }

  async screen(): Promise<ScreenInfo> {
    return {
      ...(this.#lastDocument ?? {}),
      location: this.#page.url(),
      title: await this.#page.title().catch(() => ''),
      markup: await this.#page.content().catch(() => ''),
    };
  }

  async tree(): Promise<UiNode> {
    return (await this.#page.evaluate(WEB_TREE_SCRIPT)) as UiNode;
  }

  async screenshot(path: string): Promise<boolean> {
    try {
      await this.#page.screenshot({
        path,
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
        timeout: 5000,
      });
      return true;
    } catch {
      // page may be closed or crashed; the step result still records the failure
      return false;
    }
  }

  async capture(options: CaptureOptions = {}): Promise<CapturedImage | undefined> {
    const page = this.#page;
    const view = page.viewportSize() ?? WEB_CONTEXT_DEFAULTS.viewport;
    const region = options.region ?? { x: 0, y: 0, width: view.width, height: view.height };
    const width = Math.max(1, Math.round(region.width));
    const height = Math.max(1, Math.round(region.height));
    const scale = options.maxWidth && width > options.maxWidth ? options.maxWidth / width : 1;
    try {
      // CDP lets Chromium crop and downscale in one step, with no image library.
      const cdp = await this.#context.newCDPSession(page);
      const scroll = (await page.evaluate('({ x: window.scrollX, y: window.scrollY })')) as {
        x: number;
        y: number;
      };
      const png = options.format === 'png';
      const shot = (await cdp.send('Page.captureScreenshot', {
        format: png ? 'png' : 'jpeg',
        ...(png ? {} : { quality: options.quality ?? 60 }),
        captureBeyondViewport: false,
        clip: { x: region.x + scroll.x, y: region.y + scroll.y, width, height, scale },
      })) as { data: string };
      await cdp.detach();
      return {
        data: Buffer.from(shot.data, 'base64'),
        mimeType: png ? 'image/png' : 'image/jpeg',
        width: Math.round(width * scale),
        height: Math.round(height * scale),
      };
    } catch {
      return undefined;
    }
  }

  async snapshot(): Promise<{ fileName: string; content: string }> {
    return { fileName: 'dom.html', content: await this.#page.content().catch(() => '') };
  }

  onLog(listener: (log: DriverLog) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async stopRecording(save?: { path: string; secrets: ReadonlySet<string> }): Promise<boolean> {
    if (!this.#recording) return false;
    this.#recording = false;
    if (!save) {
      await this.#context.tracing.stop();
      return false;
    }
    await mkdir(dirname(save.path), { recursive: true });
    await this.#context.tracing.stop({ path: save.path });
    try {
      await redactTraceZip(save.path, save.secrets);
      return true;
    } catch {
      // Never keep a trace we could not scrub.
      await rm(save.path, { force: true });
      return false;
    }
  }

  async screencast(
    onFrame: (frame: ScreencastFrame) => void,
    options: { maxWidth?: number; quality?: number; format?: 'jpeg' | 'png' } = {},
  ): Promise<() => Promise<void>> {
    const format = options.format ?? 'jpeg';
    const cdp = await this.#context.newCDPSession(this.#page);
    cdp.on(
      'Page.screencastFrame',
      (f: {
        data: string;
        sessionId: number;
        metadata: { deviceWidth: number; deviceHeight: number };
      }) => {
        onFrame({
          data: f.data,
          format,
          width: f.metadata.deviceWidth,
          height: f.metadata.deviceHeight,
        });
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      },
    );
    await cdp.send('Page.startScreencast', {
      format,
      ...(format === 'jpeg' ? { quality: options.quality ?? 50 } : {}),
      maxWidth: options.maxWidth ?? 640,
      maxHeight: 480,
      everyNthFrame: 2,
    });
    return async () => {
      await cdp.send('Page.stopScreencast').catch(() => {});
      await cdp.detach().catch(() => {});
    };
  }

  async captureHuman(
    options: HumanCaptureOptions,
    listener: (event: HumanEvent) => void,
  ): Promise<void> {
    const page = this.#page;
    let stopped = false;
    const emit = (e: HumanEvent) => {
      if (stopped) return;
      if (e.kind === 'stop') stopped = true;
      listener(e);
    };
    await page.exposeBinding(CAPTURE_BINDING, (_source, raw: unknown) => {
      const e = raw as HumanEvent;
      if (!e || typeof e !== 'object' || typeof e.kind !== 'string') return;
      // Defence in depth: a secret field's value is dropped even if a page script sent one.
      if ((e.kind === 'fill' || e.kind === 'select') && e.secret) delete e.value;
      emit(e);
    });
    const script = captureScript({ title: options.title });
    await page.addInitScript({ content: script });
    await page.evaluate(script).catch(() => {});
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) emit({ kind: 'open', location: frame.url() });
    });
    page.on('close', () => emit({ kind: 'stop', location: page.url() }));
  }

  async close(): Promise<void> {
    await this.#context.close();
  }
}

/**
 * Demo mode (D60): opens `url` in a clean Chromium app window (a fresh profile, no address bar,
 * no extensions or bookmarks) at a fixed size, for screen recordings. Resolves to a function
 * that closes it.
 */
export async function openAppWindow(
  url: string,
  size: { width: number; height: number } = { width: 1920, height: 1080 },
): Promise<() => Promise<void>> {
  const { mkdtemp } = await import('node:fs/promises');
  const { removeOwned } = await import('@shakedown-dev/core');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const profile = await mkdtemp(join(tmpdir(), 'app-window-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    viewport: null,
    args: [
      `--app=${url}`,
      `--window-size=${size.width},${size.height}`,
      '--window-position=0,0',
      '--force-device-scale-factor=1',
      '--hide-scrollbars',
    ],
  });
  return async () => {
    await context.close().catch(() => {});
    await removeOwned(profile, tmpdir()).catch(() => {});
  };
}
