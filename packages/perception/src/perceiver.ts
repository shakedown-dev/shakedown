import type { CapturedImage, DriverSession } from '@shakedown-dev/drivers';
import type { Target } from '@shakedown-dev/spec';
import {
  buildView,
  diffViews,
  queryView,
  type RenderMode,
  renderView,
  targetFor,
  type View,
  type ViewQuery,
} from './view.js';

/**
 * The ladder bound to one driver session. It keeps only the latest view: older views are
 * dropped, so a caller never needs to hold stale snapshots in its context.
 */
export class Perceiver {
  readonly #session: DriverSession;
  #last: View | undefined;

  constructor(session: DriverSession) {
    this.#session = session;
  }

  /** Reads the screen now and makes it the latest view. */
  async refresh(): Promise<View> {
    const view = buildView(
      await this.#session.tree(),
      this.#session.location(),
      this.#last?.origin,
    );
    this.#last = view;
    return view;
  }

  get latest(): View | undefined {
    return this.#last;
  }

  /** Rung 1: the compact view of the whole screen. */
  async look(mode: RenderMode = 'interactive'): Promise<string> {
    return renderView(await this.refresh(), mode);
  }

  /** Rung 2: what changed since the latest view (the whole view if there was none). */
  async changes(mode: RenderMode = 'interactive'): Promise<string> {
    const prev = this.#last;
    const next = await this.refresh();
    return prev ? diffViews(prev, next, mode) : renderView(next, mode);
  }

  /** Rung 3: matching lines only, read fresh. */
  async query(query: ViewQuery): Promise<string> {
    return queryView(await this.refresh(), query);
  }

  /** Stable Script target for a ref in the latest view. */
  target(ref: string): Target | undefined {
    return this.#last ? targetFor(this.#last, ref) : undefined;
  }

  /** Rung 4: one element, cropped and downscaled. */
  async crop(ref: string, maxWidth = 400): Promise<CapturedImage | undefined> {
    const node = this.#last?.byRef.get(ref);
    if (!node?.bounds || node.bounds.width < 1 || node.bounds.height < 1) return undefined;
    const pad = 8;
    const region = {
      x: Math.max(0, node.bounds.x - pad),
      y: Math.max(0, node.bounds.y - pad),
      width: node.bounds.width + pad * 2,
      height: node.bounds.height + pad * 2,
    };
    return this.#session.capture({ region, maxWidth });
  }

  /** Rung 5: the visible screen, downscaled. Last resort. */
  async screenshot(maxWidth = 800): Promise<CapturedImage | undefined> {
    return this.#session.capture({ maxWidth });
  }
}
