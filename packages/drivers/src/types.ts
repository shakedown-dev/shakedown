/**
 * The driver interface: one engine, many surfaces.
 *
 * The Runner talks only to this interface. A driver turns typed actions into input on one kind
 * of surface and reports what it sees. Today there is one adapter, `web` (Playwright). The
 * devices track adds `android` (ADB + UIAutomator2), `ios` (XCUITest via simctl, macOS hosts
 * only), `windows` (UI Automation) and `macos` (Accessibility API), each implementing exactly
 * this interface, so the Runner, the shift clock, sync points and invariants work unchanged.
 *
 * Rules for every adapter:
 * - Deterministic. Same actions on the same build and state give the same observations.
 *   Anything that can make a run differ (animations, clocks, locale) is pinned by the adapter.
 * - No AI. Drivers are part of the run loop; they never import an AI package or LLM SDK.
 * - No browser-only words in this file. "Location" is a URL on the web, a screen or activity
 *   on Android, a deep link on iOS, a window on desktop. "Markup" is HTML on the web, the view
 *   hierarchy XML on Android, the accessibility hierarchy on iOS and desktop.
 * - Guardrails are the Runner's; adapters enforce what they are handed (target policy,
 *   rate limit, user-agent where the surface has one) and never weaken it.
 * - Sync points are not a driver concern. The Runner's shift clock decides when a Shift may
 *   continue; a driver only executes actions (docs/decisions.md D26).
 */

export type DriverKind = 'web' | 'http' | 'android' | 'ios' | 'windows' | 'macos';

/**
 * How a step finds an element. Never text-only, so translated and right-to-left UIs stay stable.
 *
 * - `testid`: the stable id the app's developers set. Web: `data-testid`. Android: resource-id
 *   or content-desc test tag (Compose `testTag`, Flutter semantics key, React Native `testID`).
 *   iOS: `accessibilityIdentifier`. Windows: UI Automation `AutomationId`. macOS: `AXIdentifier`.
 * - `role` + `name`: the accessibility role and accessible name. Web: ARIA. Android: class
 *   mapped to a role (button, textbox, checkbox, ...) plus content description or label.
 *   iOS/macOS: AX role plus label. Windows: ControlType plus Name.
 */
export type ElementTarget = { testid: string } | { role: string; name: string };

/** What an action does, with values already resolved (no `${data.*}` left). */
export type DriverAction =
  /** Opens a location. Web: an absolute URL. Devices: a deep link or screen id. */
  | { kind: 'open'; location: string }
  | { kind: 'click'; target: ElementTarget }
  | { kind: 'fill'; target: ElementTarget; value: string }
  | { kind: 'select'; target: ElementTarget; value: string }
  | {
      kind: 'waitFor';
      target: ElementTarget;
      state: 'visible' | 'hidden' | 'attached' | 'detached';
    }
  /** The http driver only (D52): one HTTP call; `location` is a path on the base URL. */
  | {
      kind: 'request';
      method: string;
      location: string;
      form?: Record<string, string>;
      json?: unknown;
      expectStatus?: number;
    };

export type ActionOutcome = { ok: true } | { ok: false; error: string };

/** A property the Runner can read to check an `expect` step. */
export type ElementProperty = 'visible' | 'text' | 'value' | 'count';

export interface ElementReading {
  visible: boolean;
  text: string;
  value: string;
  count: number;
}

/**
 * One node of the structured tree, the same shape on every surface. Only what a user can see
 * or act on is kept; layout wrappers are collapsed. `ref` is short and stable within one
 * snapshot so AI packages can point at nodes cheaply (perception, not the Runner).
 */
export interface UiNode {
  ref: string;
  role: string;
  name?: string;
  testid?: string;
  value?: string;
  /** Short state flags, e.g. disabled, checked, selected, expanded, focused, required. */
  states?: string[];
  /** Device-independent pixels in the surface's coordinate space. */
  bounds?: Bounds;
  /** True when the node accepts input (click, fill, select). */
  interactive?: boolean;
  children?: UiNode[];
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** An image of the screen held in memory, for AI packages (perception), never for pass/fail. */
export interface CapturedImage {
  data: Buffer;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

export interface CaptureOptions {
  /** Only this region (surface coordinates). Default: the visible screen. */
  region?: Bounds;
  /** Downscale so the image is at most this wide. */
  maxWidth?: number;
  /** JPEG quality, 1-100. Default 60. */
  quality?: number;
  /** Default jpeg; png for lossless frames (failure clips, D58). */
  format?: 'jpeg' | 'png';
}

/** What the surface currently shows, for guardrails (challenge detection) and evidence. */
export interface ScreenInfo {
  location: string;
  title: string;
  /** Web: HTML. Devices: the platform hierarchy dump. */
  markup: string;
  /** Web only: status and headers of the last main document. */
  status?: number;
  headers?: Record<string, string>;
}

/** A log line the surface produced while a step ran: console output or network traffic. */
export type DriverLog =
  | { channel: 'console'; line: Record<string, unknown> }
  | { channel: 'network'; line: Record<string, unknown> };

/**
 * Network policy handed to the driver by the Runner. Web enforces it per request. Device
 * drivers enforce it through a proxy when they gain network control; until then they report
 * `networkPolicy: false` and the Runner refuses public targets for them.
 */
export interface NetworkPolicy {
  /** Called for each top-level navigation. A refusal aborts it and fails the step. */
  checkNavigation(host: string): Promise<{ allowed: true } | { allowed: false; message: string }>;
  /** Called before every request; waits for the per-host rate limiter. */
  beforeRequest(host: string): Promise<void>;
}

export interface DriverCapabilities {
  /** Can pin the surface's wall clock to a fixed time (docs/decisions.md D28). */
  fixedClock: boolean;
  /** Can record a replayable trace or recording of a Shift. */
  recording: boolean;
  /** Reports console and network logs. */
  logs: boolean;
  /** Enforces a NetworkPolicy on every request. */
  networkPolicy: boolean;
  /** Can watch a person use the surface and report typed intent (Recorder, S11). */
  humanCapture: boolean;
  /** Can stream small live frames of the screen for a watcher (Studio's live view, D53). */
  screencast: boolean;
}

/** One live frame for a watcher: a small JPEG, never stored, never used for pass/fail. */
export interface ScreencastFrame {
  /** Base64 image (JPEG unless the screencast asked for PNG). */
  data: string;
  format: 'jpeg' | 'png';
  width: number;
  height: number;
}

/** The accessibility info around an element a person acted on. */
export interface HumanContext {
  role?: string;
  name?: string;
  label?: string;
  landmark?: string;
  heading?: string;
}

/**
 * What a person did, as intent (S11, D49). Never coordinates. A secret field's value is never
 * reported: `secret: true` and no `value`.
 */
export type HumanEvent = (
  | { kind: 'open'; location: string }
  | {
      kind: 'click' | 'fill' | 'select';
      location: string;
      /** Absent when the element has no test id and no unique role + name. */
      target?: ElementTarget;
      context: HumanContext;
      value?: string;
      secret?: boolean;
    }
  | {
      /** A value the person marked as expected ("Check this"). */
      kind: 'check';
      location: string;
      target?: ElementTarget;
      context: HumanContext;
      property: 'text' | 'value' | 'visible';
      value?: string;
    }
  /** The person pressed Stop, or closed the window. */
  | { kind: 'stop'; location: string }
) & {
  /**
   * The screen right before this event, i.e. the result of the previous action. Lets the
   * Recorder attribute every screen change to the step that caused it, with no timing guesses.
   */
  before?: UiNode;
};

export interface HumanCaptureOptions {
  /** Shown in the recording toolbar, e.g. "Recording: cashier". */
  title: string;
}

export interface SessionOptions {
  /** Shift id, used to label recordings. */
  name: string;
  /** Where relative locations resolve. Web: the Project baseUrl. */
  baseUrl: string;
  /** Identifies Shakedown to the app where the surface has a user-agent. */
  userAgent: string;
  /** Per-action timeout in milliseconds. */
  timeoutMs: number;
  network: NetworkPolicy;
  /** Pin the clock to this ISO time. Only when `capabilities.fixedClock`. */
  fixedTime?: string;
  /** Start a recording for the whole Shift. */
  recording?: { screenshots: boolean };
}

/** One Shift's view of the surface: a fresh, isolated session (new browser context, app data). */
export interface DriverSession {
  perform(action: DriverAction): Promise<ActionOutcome>;
  /**
   * The message of a navigation the network policy refused since the last call, if any. The
   * Runner clears it before each step and stops the Shift with a guardrail Finding when set.
   */
  takePolicyViolation(): string | undefined;
  /** Reads one property of an element. Throws when it cannot be read right now. */
  read<P extends ElementProperty>(target: ElementTarget, property: P): Promise<ElementReading[P]>;
  /** The current location as the surface reports it (web: the URL). */
  location(): string;
  /** True when the element is a secret input (web: type=password); its value is then redacted. */
  isSecretInput(target: ElementTarget): Promise<boolean>;
  screen(): Promise<ScreenInfo>;
  /** Interactive-first structured tree of what is on screen. Used by AI packages only. */
  tree(): Promise<UiNode>;
  /** Writes a PNG of what is on screen. Resolves false when nothing could be captured. */
  screenshot(path: string): Promise<boolean>;
  /**
   * A cropped, downscaled image in memory, for the cheap end of the perception ladder.
   * Undefined when the surface can't capture right now.
   */
  capture(options?: CaptureOptions): Promise<CapturedImage | undefined>;
  /** Markup snapshot for step evidence, with its file name (web: dom.html). */
  snapshot(): Promise<{ fileName: string; content: string }>;
  /** Subscribes to logs. Returns an unsubscribe function. */
  onLog(listener: (log: DriverLog) => void): () => void;
  /**
   * Stops the recording. With `path`, saves it there after scrubbing every secret in `secrets`;
   * resolves false (and keeps nothing) if it could not be scrubbed.
   */
  stopRecording(save?: { path: string; secrets: ReadonlySet<string> }): Promise<boolean>;
  /**
   * Starts reporting what a person does in this session (only with `capabilities.humanCapture`,
   * on a session opened for a person, e.g. headed). Events arrive in order. Guardrails stay on.
   */
  captureHuman?(options: HumanCaptureOptions, listener: (event: HumanEvent) => void): Promise<void>;
  /**
   * Streams live frames to a watcher until the returned function is called (only with
   * `capabilities.screencast`). Read-only: it never changes what the session does.
   */
  screencast?(
    onFrame: (frame: ScreencastFrame) => void,
    options?: { maxWidth?: number; quality?: number; format?: 'jpeg' | 'png' },
  ): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

export interface Driver {
  readonly kind: DriverKind;
  readonly capabilities: DriverCapabilities;
  openSession(options: SessionOptions): Promise<DriverSession>;
  /**
   * App-level state reset owned by the surface, run before a Run (D25): e.g. clear app data on
   * Android, erase a simulator, delete a desktop app's data folder. Web has nothing to do: every
   * session is a fresh browser context. The Project's own reset hook (HTTP) runs separately.
   */
  resetApp(): Promise<void>;
  close(): Promise<void>;
}

/** Thrown when a Script names a driver that isn't available on this host or in this version. */
export class DriverUnavailableError extends Error {
  constructor(
    readonly kind: DriverKind,
    message: string,
  ) {
    super(message);
    this.name = 'DriverUnavailableError';
  }
}
