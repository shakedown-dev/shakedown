import type { RateLimitConfig } from '@shakedown-dev/spec';
import { normalizeHost } from './hosts.js';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

interface Bucket {
  tokens: number;
  last: number;
  queue: Promise<void>;
}

/**
 * Per-host token bucket. One instance is shared by every Shift in a Run, so the limit holds
 * across all browsers together. Requests to the same host are served in arrival order.
 * This only changes timing, never results.
 */
export class HostRateLimiter {
  readonly #rps: number;
  readonly #burst: number;
  readonly #clock: Clock;
  readonly #buckets = new Map<string, Bucket>();

  constructor(config: RateLimitConfig, clock: Clock = systemClock) {
    this.#rps = config.requestsPerSecond;
    this.#burst = Math.max(1, config.burst);
    this.#clock = clock;
  }

  get requestsPerSecond(): number {
    return this.#rps;
  }

  /** Resolves when a request to `host` may be sent. */
  acquire(rawHost: string): Promise<void> {
    const host = normalizeHost(rawHost);
    let bucket = this.#buckets.get(host);
    if (!bucket) {
      bucket = { tokens: this.#burst, last: this.#clock.now(), queue: Promise.resolve() };
      this.#buckets.set(host, bucket);
    }
    const b = bucket;
    const turn = b.queue.then(() => this.#take(b));
    b.queue = turn;
    return turn;
  }

  async #take(b: Bucket): Promise<void> {
    for (;;) {
      const now = this.#clock.now();
      b.tokens = Math.min(this.#burst, b.tokens + ((now - b.last) / 1000) * this.#rps);
      b.last = now;
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return;
      }
      await this.#clock.sleep(Math.ceil(((1 - b.tokens) / this.#rps) * 1000));
    }
  }
}
