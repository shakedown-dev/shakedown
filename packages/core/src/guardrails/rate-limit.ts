import {
  DEFAULT_BURST,
  DEFAULT_LOCAL_REQUESTS_PER_SECOND,
  DEFAULT_REQUESTS_PER_SECOND,
  type RateLimitConfig,
} from '@shakedown-dev/spec';
import { classifyHost, normalizeHost } from './hosts.js';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

interface Bucket {
  rps: number;
  burst: number;
  tokens: number;
  last: number;
  queue: Promise<void>;
}

/**
 * The limit for one host (D54). A project's `rateLimit` applies to every host; without one,
 * loopback, private-network and `*.local`/`*.internal` hosts (the developer's own app) get 50
 * requests/s and public hosts 10/s.
 */
export function rateLimitFor(
  rawHost: string,
  config?: RateLimitConfig,
): { requestsPerSecond: number; burst: number } {
  if (config) return { requestsPerSecond: config.requestsPerSecond, burst: config.burst };
  const local = classifyHost(rawHost) !== 'public';
  return {
    requestsPerSecond: local ? DEFAULT_LOCAL_REQUESTS_PER_SECOND : DEFAULT_REQUESTS_PER_SECOND,
    burst: DEFAULT_BURST,
  };
}

/**
 * Per-host token bucket. One instance is shared by every Shift in a Run, so the limit holds
 * across all browsers together. Requests to the same host are served in arrival order.
 * This only changes timing, never results.
 */
export class HostRateLimiter {
  readonly #config: RateLimitConfig | undefined;
  readonly #clock: Clock;
  readonly #buckets = new Map<string, Bucket>();

  constructor(config?: RateLimitConfig, clock: Clock = systemClock) {
    this.#config = config;
    this.#clock = clock;
  }

  /** The limit `host` gets. */
  limitFor(rawHost: string): { requestsPerSecond: number; burst: number } {
    return rateLimitFor(rawHost, this.#config);
  }

  /** Resolves when a request to `host` may be sent. */
  acquire(rawHost: string): Promise<void> {
    const host = normalizeHost(rawHost);
    let bucket = this.#buckets.get(host);
    if (!bucket) {
      const limit = this.limitFor(host);
      const burst = Math.max(1, limit.burst);
      bucket = {
        rps: limit.requestsPerSecond,
        burst,
        tokens: burst,
        last: this.#clock.now(),
        queue: Promise.resolve(),
      };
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
      b.tokens = Math.min(b.burst, b.tokens + ((now - b.last) / 1000) * b.rps);
      b.last = now;
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return;
      }
      await this.#clock.sleep(Math.ceil(((1 - b.tokens) / b.rps) * 1000));
    }
  }
}
