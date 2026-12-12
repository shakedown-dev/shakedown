import type {
  ActionOutcome,
  CapturedImage,
  Driver,
  DriverAction,
  DriverCapabilities,
  DriverLog,
  DriverSession,
  ElementProperty,
  ElementReading,
  ElementTarget,
  ScreenInfo,
  SessionOptions,
  UiNode,
} from '../types.js';

/**
 * The `http` driver (D52): plain HTTP calls against the app, for crowd members. A session is a
 * cookie jar on the Project's base URL; it has no screen. Same guardrails as every driver: the
 * target check on every host, the Run's rate limit and the user-agent on every request.
 * Redirects are not followed (a redirect is an answer, and the next step says where to go), so
 * every request is one request.
 */
const HTTP_CAPABILITIES: DriverCapabilities = {
  fixedClock: false,
  recording: false,
  logs: true,
  networkPolicy: true,
  humanCapture: false,
  screencast: false,
};

export function createHttpDriver(): Driver {
  return {
    kind: 'http',
    capabilities: HTTP_CAPABILITIES,
    openSession: async (o) => new HttpSession(o),
    resetApp: async () => {},
    close: async () => {},
  };
}

class HttpSession implements DriverSession {
  readonly #o: SessionOptions;
  readonly #cookies = new Map<string, string>();
  readonly #listeners = new Set<(log: DriverLog) => void>();
  #blocked: string | undefined;
  #last:
    | { location: string; status: number; headers: Record<string, string>; body: string }
    | undefined;

  constructor(o: SessionOptions) {
    this.#o = o;
  }

  takePolicyViolation(): string | undefined {
    const v = this.#blocked;
    this.#blocked = undefined;
    return v;
  }

  async perform(action: DriverAction): Promise<ActionOutcome> {
    if (action.kind !== 'request')
      return {
        ok: false,
        error: `The http driver only makes requests; "${action.kind}" needs a screen (use driver: web).`,
      };
    const url = new URL(action.location, this.#o.baseUrl);
    const decision = await this.#o.network.checkNavigation(url.hostname);
    if (!decision.allowed) {
      this.#blocked = decision.message;
      return { ok: false, error: decision.message };
    }
    await this.#o.network.beforeRequest(url.host);
    const headers: Record<string, string> = { 'user-agent': this.#o.userAgent };
    if (this.#cookies.size)
      headers.cookie = [...this.#cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    let body: string | undefined;
    if (action.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(action.form).toString();
    } else if (action.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(action.json);
    }
    try {
      const res = await fetch(url, {
        method: action.method,
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.#o.timeoutMs),
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const eq = pair?.indexOf('=') ?? -1;
        if (!pair || eq < 1) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (/max-age=0|expires=thu, 01 jan 1970/i.test(c)) this.#cookies.delete(name);
        else this.#cookies.set(name, value);
      }
      const text = await res.text();
      this.#last = {
        location: url.toString(),
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: text,
      };
      for (const l of this.#listeners)
        l({
          channel: 'network',
          line: { method: action.method, url: url.toString(), status: res.status },
        });
      const ok =
        action.expectStatus !== undefined ? res.status === action.expectStatus : res.status < 400;
      return ok
        ? { ok: true }
        : {
            ok: false,
            error: `${action.method} ${url.pathname} answered ${res.status}${action.expectStatus !== undefined ? `, expected ${action.expectStatus}` : ''}`,
          };
    } catch (e) {
      return { ok: false, error: `${action.method} ${url.pathname}: ${(e as Error).message}` };
    }
  }

  async read<P extends ElementProperty>(_t: ElementTarget, _p: P): Promise<ElementReading[P]> {
    throw new Error('The http driver has no screen to read.');
  }

  location(): string {
    return this.#last?.location ?? this.#o.baseUrl;
  }

  async isSecretInput(): Promise<boolean> {
    return false;
  }

  async screen(): Promise<ScreenInfo> {
    return {
      location: this.location(),
      title: '',
      markup: this.#last?.body ?? '',
      ...(this.#last ? { status: this.#last.status, headers: this.#last.headers } : {}),
    };
  }

  async tree(): Promise<UiNode> {
    return { ref: 'e1', role: 'document' };
  }

  async screenshot(): Promise<boolean> {
    return false;
  }

  async capture(): Promise<CapturedImage | undefined> {
    return undefined;
  }

  async snapshot(): Promise<{ fileName: string; content: string }> {
    return { fileName: 'response.txt', content: this.#last?.body ?? '' };
  }

  onLog(listener: (log: DriverLog) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async stopRecording(): Promise<boolean> {
    return false;
  }

  async close(): Promise<void> {
    this.#cookies.clear();
  }
}
